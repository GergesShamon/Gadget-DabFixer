/**
 * src/api.js — MediaWiki API communication layer.
 *
 * The shared api instance is initialized once from init.js via initApi().
 */

import { normTitle } from './titles.js';
import { dabCache, entriesCache, profilesCache, getEntryTplRe } from './config.js';
import { maskWikitext } from './wikitext.js';
import { logger } from './logger.js';

/** Shared mw.Api instance — set by initApi() */
export let api = null;

/**
 * Initializes the API instance (called once from init.js).
 * @param {mw.Api} instance
 */
export function initApi( instance ) {
	api = instance;
}

/* ------------------------------------------------------------------ *
 * Generic queries
 * ------------------------------------------------------------------ */

/**
 * Executes an API query following continuation tokens.
 * @param {Object} params
 * @param {Function} onPage Called for each page object in every response chunk
 */
async function runQuery( params, onPage ) {
	let currentParams = params;
	for ( let guard = 0; guard < 10; guard++ ) {
		const d = await api.get( currentParams );
		( ( d.query && d.query.pages ) || [] ).forEach( onPage );
		if ( !d.continue ) {
			break;
		}
		currentParams = Object.assign( {}, currentParams, d.continue );
	}
}

/* ------------------------------------------------------------------ *
 * Disambiguation link detection
 * ------------------------------------------------------------------ */

/**
 * Checks a batch of titles and updates dabCache with disambiguation status.
 * @param {string[]} titles
 */
export async function checkTitles( titles ) {
	const todo = Array.from( new Set( titles ) ).filter( ( t ) => !dabCache.has( t ) );
	const chunks = [];
	for ( let i = 0; i < todo.length; i += 50 ) {
		chunks.push( todo.slice( i, i + 50 ) );
	}

	await Promise.all( chunks.map( async ( chunk ) => {
		const data = await api.get( {
			action: 'query',
			prop: 'pageprops',
			ppprop: 'disambiguation',
			titles: chunk.join( '|' ),
			redirects: 1,
			formatversion: 2
		} );
		const q = data.query || {};
		const norm = {};
		const redir = {};
		const dabs = new Set();

		( q.normalized || [] ).forEach( ( n ) => {
			norm[ n.from ] = n.to;
		} );
		( q.redirects || [] ).forEach( ( r ) => {
			redir[ r.from ] = r.to;
		} );
		( q.pages || [] ).forEach( ( p ) => {
			if ( p.pageprops && 'disambiguation' in p.pageprops ) {
				dabs.add( p.title );
			}
		} );
		chunk.forEach( ( t ) => {
			let f = norm[ t ] || t;
			while ( redir[ f ] ) {
				f = redir[ f ];
			}
			dabCache.set( t, dabs.has( f ) );
		} );
	} ) );
}

/* ------------------------------------------------------------------ *
 * Fetching wikitext
 * ------------------------------------------------------------------ */

/**
 * Fetches current page wikitext, or a single section if section number is given.
 * @param {number|undefined} section
 * @return {Promise<{revid: number, text: string}>}
 */
export async function fetchWikitext( section ) {
	const params = {
		action: 'query',
		prop: 'revisions',
		rvprop: 'ids|content',
		rvslots: 'main',
		titles: mw.config.get( 'wgPageName' ),
		formatversion: 2
	};
	if ( section !== undefined ) {
		params.rvsection = section;
	}
	const d = await api.get( params );
	const page = d.query && d.query.pages && d.query.pages[ 0 ];
	const r = page && page.revisions && page.revisions[ 0 ];
	if ( !page || !r ) {
		logger.warn(
			'Page or revision not found when fetching wikitext for:',
			mw.config.get( 'wgPageName' ),
			'section:',
			section
		);
	}
	const content = ( r && r.slots && r.slots.main && r.slots.main.content ) || '';
	return { revid: ( r && r.revid ) || 0, text: content };
}

/**
 * Parses a wikitext fragment via MediaWiki's action=parse API and returns rendered HTML.
 * @param {string} wikitext Wikitext fragment to parse
 * @return {Promise<string>} Rendered HTML string
 */
export async function parseWikitext( wikitext ) {
	const data = await api.get( {
		action: 'parse',
		text: wikitext,
		title: mw.config.get( 'wgPageName' ),
		prop: 'text',
		disablelimitreport: 1,
		disableeditsection: 1,
		disabletoc: 1,
		contentmodel: 'wikitext',
		formatversion: 2
	} );
	return ( data && data.parse && data.parse.text ) || '';
}

/* ------------------------------------------------------------------ *
 * Fetching disambiguation entries
 * ------------------------------------------------------------------ */

/**
 * Fetches candidate pages listed in a disambiguation page with their
 * descriptions, extracts, and pageviews.
 * @param {string} T Disambiguation page title
 * @return {Promise<Array>}
 */
async function fetchDabEntries( T ) {
	// 1) Disambiguation page wikitext (following redirect if T is a redirect)
	const d = await api.get( {
		action: 'query',
		prop: 'revisions',
		rvprop: 'content',
		rvslots: 'main',
		titles: T,
		redirects: 1,
		formatversion: 2
	} );
	const page = d.query && d.query.pages && d.query.pages[ 0 ];
	if ( !page || page.missing || !page.revisions || !page.revisions[ 0 ] ) {
		logger.warn( 'Disambiguation page missing or has no revisions for title:', T );
		return [];
	}
	const dabTitle = page.title;
	const mainSlot = page.revisions[ 0 ].slots && page.revisions[ 0 ].slots.main;
	const text = maskWikitext( ( mainSlot && mainSlot.content ) || '' );

	// 2) First link on each list line starting with * or #
	const linkRe = /\[\[[ \t]*:?[ \t]*([^[\]|{}<>\n]+?)[ \t]*(?:\|[^[\]]*)?]]/;
	const tplRe = getEntryTplRe();
	const seen = new Set();
	const wanted = [];

	text.split( '\n' ).forEach( ( line ) => {
		if ( !/^[*#]+/.test( line ) ) {
			return;
		}
		const m1 = linkRe.exec( line );
		const m2 = tplRe ? tplRe.exec( line ) : null;
		let m = null;
		if ( m1 && m2 ) {
			m = m1.index < m2.index ? m1 : m2;
		} else {
			m = m1 || m2;
		}
		if ( !m ) {
			return;
		}
		const t = normTitle( m[ 1 ].split( '#' )[ 0 ] );
		if ( !t || seen.has( t ) ) {
			return;
		}
		const mt = mw.Title.newFromText( t );
		if ( !mt || mt.getNamespaceId() !== 0 ) {
			return;
		}
		seen.add( t );
		wanted.push( t );
	} );

	if ( !wanted.length ) {
		logger.warn( 'No candidate links found in disambiguation page wikitext for title:', T );
		return [];
	}

	// 3) Resolve redirects and fetch descriptions, extracts, and pageviews (chunks of 50)
	const chunks = [];
	for ( let i = 0; i < wanted.length; i += 50 ) {
		chunks.push( wanted.slice( i, i + 50 ) );
	}
	const info = {}; // Final resolved title -> page data
	const finalOf = {}; // Original title -> final resolved title

	await Promise.all( chunks.map( async ( chunk ) => {
		try {
			let params = {
				action: 'query',
				prop: 'description|extracts|pageviews',
				exintro: 1,
				explaintext: 1,
				exlimit: 'max',
				exchars: 400,
				pvipdays: 30,
				titles: chunk.join( '|' ),
				redirects: 1,
				formatversion: 2,
				continue: ''
			};
			const norm = {};
			const redir = {};

			for ( let guard = 0; guard < 20; guard++ ) {
				const r = await api.get( params );
				const q = r.query || {};
				( q.normalized || [] ).forEach( ( n ) => {
					norm[ n.from ] = n.to;
				} );
				( q.redirects || [] ).forEach( ( x ) => {
					redir[ x.from ] = x.to;
				} );
				( q.pages || [] ).forEach( ( p ) => {
					info[ p.title ] = Object.assign( info[ p.title ] || {}, p );
				} );
				if ( !r.continue ) {
					break;
				}
				params = Object.assign( {}, params, r.continue );
			}
			chunk.forEach( ( t ) => {
				let f = norm[ t ] || t;
				while ( redir[ f ] ) {
					f = redir[ f ];
				}
				finalOf[ t ] = f;
			} );
		} catch ( e ) {
			logger.error( 'Failed to fetch candidate entry details chunk:', e );
			throw e;
		}
	} ) );

	// 4) Preserve original page order without duplicates, missing pages, or the dab page itself
	const out = [];
	const done = new Set();
	wanted.forEach( ( t ) => {
		const f = finalOf[ t ];
		const p = info[ f ];
		if ( !p || p.missing || f === dabTitle || done.has( f ) ) {
			return;
		}
		done.add( f );
		out.push( {
			title: p.title,
			description: p.description,
			extract: ( p.extract || '' ).replace( /\s+/g, ' ' ).trim(),
			views: Object.values( p.pageviews || {} ).reduce( ( s, v ) => s + ( v || 0 ), 0 )
		} );
	} );
	return out;
}

/**
 * Cached version of fetchDabEntries — can be pre-triggered on hover.
 * @param {string} T
 * @return {Promise<Array>}
 */
export function getEntries( T ) {
	if ( !entriesCache.has( T ) ) {
		entriesCache.set( T, fetchDabEntries( T ).catch( ( e ) => {
			entriesCache.delete( T );
			throw e;
		} ) );
	}
	return entriesCache.get( T );
}

/* ------------------------------------------------------------------ *
 * Candidate profiles and backlinks
 * ------------------------------------------------------------------ */

/**
 * Fetches candidate page profiles and detects whether each links back to current page.
 * @param {Array} entries
 * @return {Promise<Object>} map: title -> { extract, linksHere }
 */
async function fetchProfiles( entries ) {
	const prof = {};
	entries.forEach( ( e ) => {
		prof[ e.title ] = { extract: e.extract || '', linksHere: false };
	} );
	const titles = entries.map( ( e ) => e.title );
	const jobs = [];
	for ( let i = 0; i < titles.length; i += 50 ) {
		jobs.push( runQuery( {
			action: 'query',
			prop: 'links',
			pltitles: mw.config.get( 'wgPageName' ),
			pllimit: 'max',
			titles: titles.slice( i, i + 50 ).join( '|' ),
			formatversion: 2,
			continue: ''
		}, ( p ) => {
			if ( prof[ p.title ] && p.links && p.links.length ) {
				prof[ p.title ].linksHere = true;
			}
		} ).catch( ( e ) => {
			logger.warn( 'Failed to fetch candidate backlinks chunk:', e );
		} ) );
	}
	await Promise.all( jobs );
	return prof;
}

/**
 * Cached version of fetchProfiles.
 * @param {string} T
 * @return {Promise<Object>}
 */
export function getProfiles( T ) {
	if ( !profilesCache.has( T ) ) {
		profilesCache.set( T, getEntries( T ).then( fetchProfiles ).catch( ( e ) => {
			profilesCache.delete( T );
			throw e;
		} ) );
	}
	return profilesCache.get( T );
}

/**
 * Counts how many adjacent links each candidate connects to (distance-weighted).
 * @param {Array}    entries
 * @param {string[]} neighbors
 * @return {Promise<Object>} map: title -> weighted count
 */
export async function fetchNeighborHits( entries, neighbors ) {
	const hits = {};
	if ( !neighbors.length || !entries.length ) {
		return hits;
	}

	const neighborWeights = {};
	neighbors.forEach( ( name, idx ) => {
		const w = idx < 5 ? 1.5 : ( idx < 12 ? 1.0 : 0.5 );
		neighborWeights[ name ] = w;
	} );

	// Resolve redirects in neighbor titles
	const resolved = new Set( neighbors );
	try {
		const nd = await api.get( {
			action: 'query',
			titles: neighbors.join( '|' ),
			redirects: 1,
			formatversion: 2
		} );
		( ( nd.query && nd.query.redirects ) || [] ).forEach( ( r ) => {
			resolved.add( r.to );
			if ( neighborWeights[ r.from ] !== undefined ) {
				neighborWeights[ r.to ] = neighborWeights[ r.from ];
			}
		} );
	} catch ( e ) {
		logger.warn( 'Failed to pre-resolve neighbor redirects:', e );
	}

	const pl = Array.from( resolved ).slice( 0, 50 ).join( '|' );
	const titles = entries.map( ( e ) => e.title );
	const jobs = [];

	for ( let i = 0; i < titles.length; i += 50 ) {
		jobs.push( runQuery( {
			action: 'query',
			prop: 'links',
			pltitles: pl,
			pllimit: 'max',
			titles: titles.slice( i, i + 50 ).join( '|' ),
			formatversion: 2,
			continue: ''
		}, ( p ) => {
			if ( p.links && p.links.length ) {
				let totalWeight = 0;
				p.links.forEach( ( l ) => {
					const w = neighborWeights[ l.title ] !== undefined ? neighborWeights[ l.title ] : 1.0;
					totalWeight += w;
				} );
				hits[ p.title ] = Math.round( ( ( hits[ p.title ] || 0 ) + totalWeight ) * 10 ) / 10;
			}
		} ).catch( ( e ) => {
			logger.warn( 'Failed to fetch neighbor links chunk:', e );
		} ) );
	}

	await Promise.all( jobs );
	return hits;
}
