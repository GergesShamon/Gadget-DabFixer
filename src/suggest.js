/**
 * src/suggest.js — Scoring and recommendation engine for best candidate page.
 */

import { GRAPH_W, MIN_SUGGEST, MIN_MARGIN, WIKI_LANG } from './config.js';
import { titleFromLink } from './titles.js';
import { getContainingBlock, textAround, stripIgnoredElements } from './dom.js';

/* ------------------------------------------------------------------ *
 * Text normalization and lexical tokenization
 * ------------------------------------------------------------------ */

/**
 * Normalizes Arabic text (removes diacritics, tatweel, normalizes digits, alef/ya/ta marbuta).
 * @param {string} s
 * @return {string}
 */
export function normAr( s ) {
	return String( s )
		.replace( /[\u064B-\u065F\u0670\u0640]/g, '' )
		.replace( /[٠-٩]/g, ( d ) => '0123456789'[ '٠١٢٣٤٥٦٧٨٩'.indexOf( d ) ] )
		.replace( /[أإآٱ]/g, 'ا' )
		.replace( /ى/g, 'ي' )
		.replace( /ة/g, 'ه' )
		.toLowerCase();
}

/**
 * Normalizes English text (lowercases and removes apostrophes).
 * @param {string} s
 * @return {string}
 */
export function normEn( s ) {
	return String( s ).toLowerCase().replace( /[''`]/g, '' );
}

/**
 * Truncates text at word boundary.
 * @param {string} s
 * @param {number} n
 * @return {string}
 */
export function shorten( s, n ) {
	return s.length > n ? s.slice( 0, n ).replace( /\s+\S*$/, '' ) + '…' : s;
}

/** Common Arabic stopwords */
const STOP_AR = new Set( (
	'في من على الى إلى عن هو هي هذا هذه ذلك تلك التي الذي الذين كان كانت يكون اول أول او أو ثم قد لا ما مع بين عند ' +
	'كل اي أي بعد قبل حتى ان إن أن انه انها كما لكن هناك هنا ايضا أيضا أيضًا عام احد إحدى احدى ' +
	'بعض ظروف غير اخر أخرى مثل خلال حول ضمن نحو كذلك عدة عدد جميع منذ حيث ' +
	'يعد تعد تقع يقع يعتبر تعتبر أشهر اشهر أهم اهم بسبب معظم الأولى الاولى ' +
	'الثاني تم قام أثناء اثناء لدى دون فقط جدا جداً'
).split( ' ' ).map( normAr ) );

/** Common English stopwords */
const STOP_EN = new Set( (
	'a an the and or but in on at to for of with by from is are was were be been ' +
	'it its this that these those he she they we i you as so if not no nor yet ' +
	'all any both each few more most other some such than then there when where ' +
	'which who will with can do did does had has have may might must shall should ' +
	'would could about after before between into through during against under over ' +
	'above below up down out off on again further once'
).split( ' ' ) );

/** Strips common Arabic prefixes (proclitics) and nominal/plural suffixes */
function stemAr( t ) {
	let s = t.replace( /^(?:وبال|وفال|وكال|ولل|وال|بال|كال|فال|لل|ال)/, '' );
	if ( s.length >= 5 && /^و/.test( s ) ) {
		s = s.slice( 1 );
	}
	if ( s.length >= 6 && /(?:يين|يون)$/.test( s ) ) {
		s = s.slice( 0, -3 );
	} else if ( s.length >= 5 && /(?:ات|ون|ين|يه|ية|هم|ها)$/.test( s ) ) {
		s = s.slice( 0, -2 );
	} else if ( s.length >= 4 && /[ي]$/.test( s ) ) {
		s = s.slice( 0, -1 );
	}
	return s.length >= 2 ? s : t;
}

/** Strips common English inflectional suffixes */
function stemEn( t ) {
	if ( /(?:ies|ied)$/.test( t ) && t.length >= 5 ) {
		return t.slice( 0, -3 ) + 'y';
	}
	const suffixes = [
		'ments', 'ment', 'tions', 'tion', 'ness', 'ers', 'ing', 'er', 'ed', 'ly',
		'ian', 'al'
	];
	for ( const suf of suffixes ) {
		if ( t.endsWith( suf ) && ( t.length - suf.length ) >= 3 ) {
			t = t.slice( 0, -suf.length );
			break;
		}
	}
	if ( /[^s]s$/.test( t ) && t.length >= 4 ) {
		t = t.slice( 0, -1 );
	}
	return t;
}

/**
 * Checks if a token is numeric noise (1-2 digits or non-year numbers).
 * Preserves 4-digit years (1000–2099).
 * @param {string} t
 * @return {boolean}
 */
function isNumericNoise( t ) {
	if ( !/^\d+$/.test( t ) ) {
		return false;
	}
	return !/^(?:1\d{3}|20\d{2})$/.test( t );
}

/**
 * Tokenizes text after normalization, prefix/suffix stripping, and stopword filtering.
 * Uses Arabic or English rules depending on WIKI_LANG.
 * Optionally records stem -> surface word mapping for UI hints.
 * @param {string} text
 * @param {Object} [surfaceMap]
 * @return {string[]}
 */
export function tokens( text, surfaceMap ) {
	if ( !text ) {
		return [];
	}
	const isAr = WIKI_LANG === 'ar';
	const rawWords = String( text ).split( /[^\p{L}\p{N}]+/u );
	const out = [];

	for ( let i = 0; i < rawWords.length; i++ ) {
		const raw = rawWords[ i ];
		if ( raw.length < 2 ) {
			continue;
		}
		const norm = isAr ? normAr( raw ) : normEn( raw );
		if ( norm.length < 2 || isNumericNoise( norm ) ) {
			continue;
		}
		if ( isAr ) {
			if ( STOP_AR.has( norm ) ) {
				continue;
			}
			const stem = stemAr( norm );
			if ( stem.length < 2 || STOP_AR.has( stem ) ) {
				continue;
			}
			out.push( stem );
			if ( surfaceMap ) {
				if ( !surfaceMap[ stem ] || ( raw.length < surfaceMap[ stem ].length && raw.length >= 3 ) ) {
					surfaceMap[ stem ] = raw;
				}
			}
		} else {
			if ( STOP_EN.has( norm ) ) {
				continue;
			}
			const stem = stemEn( norm );
			if ( stem.length < 2 || STOP_EN.has( stem ) ) {
				continue;
			}
			out.push( stem );
			if ( surfaceMap ) {
				if ( !surfaceMap[ stem ] || ( raw.length < surfaceMap[ stem ].length && raw.length >= 3 ) ) {
					surfaceMap[ stem ] = raw;
				}
			}
		}
	}
	return out;
}

/* ------------------------------------------------------------------ *
 * DOM context extraction
 * ------------------------------------------------------------------ */

let cachedLead = null;
let cachedLeadKey = null;

/** Clears memoized leadSample cache (primarily for tests) */
export function clearLeadCache() {
	cachedLead = null;
	cachedLeadKey = null;
}

/**
 * Sample from first content paragraph of the article (fallback for weak local context).
 * Memoized per page name and revision ID.
 * @return {string}
 */
export function leadSample() {
	const revid = ( typeof mw !== 'undefined' && mw.config && mw.config.get( 'wgCurRevisionId' ) ) || 0;
	const page = ( typeof mw !== 'undefined' && mw.config && mw.config.get( 'wgPageName' ) ) || '';
	const key = page + ':' + revid;
	if ( cachedLead !== null && cachedLeadKey === key ) {
		return cachedLead;
	}
	if ( typeof document === 'undefined' ) {
		return '';
	}
	const ps = document.querySelectorAll( '#mw-content-text .mw-parser-output > p' );
	for ( let i = 0; i < ps.length; i++ ) {
		const c = ps[ i ].cloneNode( true );
		stripIgnoredElements( c );
		const t = c.textContent.replace( /\s+/g, ' ' ).trim();
		if ( t.length >= 60 ) {
			cachedLead = t.slice( 0, 600 );
			cachedLeadKey = key;
			return cachedLead;
		}
	}
	cachedLead = '';
	cachedLeadKey = key;
	return '';
}

/**
 * Locates the nearest preceding section heading (h2, h3, h4) inside #mw-content-text.
 * @param {HTMLAnchorElement} a
 * @return {string}
 */
export function sectionHeading( a ) {
	if ( typeof document === 'undefined' || !a ) {
		return '';
	}
	const content = document.getElementById( 'mw-content-text' );
	if ( !content || !content.contains( a ) ) {
		return '';
	}
	const headings = Array.from( content.querySelectorAll( 'h2, h3, h4' ) );
	let lastPreceding = null;
	for ( const h of headings ) {
		// Bit 4 indicates Node.DOCUMENT_POSITION_FOLLOWING (a follows h)
		const pos = h.compareDocumentPosition( a );
		if ( pos & 4 ) {
			lastPreceding = h;
		} else {
			break;
		}
	}
	if ( !lastPreceding ) {
		return '';
	}
	const clone = lastPreceding.cloneNode( true );
	stripIgnoredElements( clone );
	return clone.textContent.replace( /\s+/g, ' ' ).trim();
}

/**
 * Titles of pages linked from the article (excluding disambiguation links).
 * @return {Set<string>}
 */
function pageLinkTitles() {
	const s = new Set();
	if ( typeof document === 'undefined' ) {
		return s;
	}
	document.querySelectorAll( '#mw-content-text a[href]' ).forEach( ( a ) => {
		if ( a.classList.contains( 'dabfixer-link' ) ) {
			return;
		}
		const t = titleFromLink( a );
		if ( t ) {
			s.add( t );
		}
	} );
	return s;
}

/**
 * Titles of adjacent links in the same paragraph/block, closest first.
 * @param {HTMLAnchorElement} a
 * @param {number} max
 * @return {string[]}
 */
function neighborTitles( a, max ) {
	const block = getContainingBlock( a );
	const links = Array.from( block.querySelectorAll( 'a[href]' ) );
	const idx = links.indexOf( a );
	const seen = new Set();
	const out = [];

	links
		.map( ( x, i ) => ( { x: x, d: Math.abs( i - idx ) } ) )
		.filter( ( o ) => o.x !== a && !o.x.classList.contains( 'dabfixer-link' ) && !o.x.closest( 'sup.reference' ) )
		.sort( ( p, q ) => p.d - q.d )
		.forEach( ( o ) => {
			const t = titleFromLink( o.x );
			const mt = t && mw.Title.newFromText( t );
			if ( mt && mt.getNamespaceId() === 0 && !seen.has( t ) && out.length < max ) {
				seen.add( t );
				out.push( t );
			}
		} );
	return out;
}

/**
 * Constructs suggestion context surrounding a specific link.
 * @param {HTMLAnchorElement} a
 * @param {string} label
 * @param {string} T
 * @return {Object}
 */
export function buildSuggestCtx( a, label, T ) {
	const around60 = textAround( a, 60 );
	const around300 = textAround( a, 300 );
	let localText = around300.before + ' ' + around300.after;
	const immText = around60.before + ' ' + around60.after;
	const heading = sectionHeading( a );
	const exclude = new Set( tokens( T + ' ' + label ) );

	// Table & list fallback context when containing block is short
	const block = getContainingBlock( a );
	const localToks = tokens( localText ).filter( ( t ) => !exclude.has( t ) );
	if ( localToks.length < 5 && block ) {
		const tag = block.tagName ? block.tagName.toLowerCase() : '';
		if ( tag === 'td' || tag === 'th' ) {
			const tr = block.closest( 'tr' );
			if ( tr ) {
				const clone = tr.cloneNode( true );
				stripIgnoredElements( clone );
				localText = ( localText + ' ' + clone.textContent.replace( /\s+/g, ' ' ).trim() ).trim();
			}
		} else if ( tag === 'li' ) {
			const parentList = block.closest( 'ul, ol, dl' );
			if ( parentList ) {
				const clone = parentList.cloneNode( true );
				stripIgnoredElements( clone );
				localText = ( localText + ' ' + shorten( clone.textContent.replace( /\s+/g, ' ' ).trim(), 400 ) ).trim();
			}
		}
	}

	return {
		immediate: immText,
		local: localText,
		section: heading,
		lead: leadSample(),
		title: ( typeof mw !== 'undefined' && mw.config && mw.config.get( 'wgTitle' ) ) || '',
		exclude: exclude,
		linked: pageLinkTitles(),
		neighbors: neighborTitles( a, 25 )
	};
}

/* ------------------------------------------------------------------ *
 * Scoring engine (TF-IDF + graph signals + popularity)
 * ------------------------------------------------------------------ */

/**
 * Ranks candidates and picks the best match based on context and graph features.
 * @param {Array}  entries  Disambiguation candidates
 * @param {Object} prof     Candidate profiles & backlinks
 * @param {Object} c        Suggestion context from buildSuggestCtx
 * @param {Object} hood     Neighbor hit counts per candidate
 * @return {{best: Object, poor: boolean, confident: boolean}|null}
 */
export function suggestBest( entries, prof, c, hood ) {
	const N = entries.length;
	if ( N < 2 ) {
		return null;
	}

	const surfaceMap = {};
	const localTok = tokens( c.local || '', surfaceMap ).filter( ( t ) => !c.exclude.has( t ) );
	const immediateTok = c.immediate ?
		tokens( c.immediate, surfaceMap ).filter( ( t ) => !c.exclude.has( t ) ) :
		[];
	const sectionTok = c.section ?
		tokens( c.section, surfaceMap ).filter( ( t ) => !c.exclude.has( t ) ) :
		[];

	const poor = new Set( localTok ).size < 5; // Weak context: rely more on article lead
	const w = {};

	function add( list, weight ) {
		list.forEach( ( t ) => {
			if ( !c.exclude.has( t ) ) {
				w[ t ] = Math.max( w[ t ] || 0, weight );
			}
		} );
	}

	add( tokens( c.lead || '', surfaceMap ), poor ? 3 : 1 );
	add( tokens( c.title || '', surfaceMap ), 2 );
	if ( immediateTok.length ) {
		add( localTok, 2 );
		add( immediateTok, 4 );
	} else {
		add( localTok, 3 );
	}
	if ( sectionTok.length ) {
		add( sectionTok, 2.5 );
	}

	const docs = entries.map( ( e ) => {
		const p = ( prof && prof[ e.title ] ) || {};
		const q = ( e.title.match( /\(([^)]*)\)\s*$/ ) || [] )[ 1 ] || '';
		const desc = e.description || '';
		// Give 2x weight to description and parenthetical qualifier
		const textToTokenize = e.title + ' ' + q + ' ' + q + ' ' + desc + ' ' + desc + ' ' + ( p.extract || '' );
		const toks = tokens( textToTokenize, surfaceMap );
		const tf = {};
		toks.forEach( ( t ) => {
			tf[ t ] = ( tf[ t ] || 0 ) + 1;
		} );
		return {
			title: e.title,
			tf: tf,
			len: toks.length,
			linksHere: p.linksHere,
			hood: ( hood && hood[ e.title ] ) || 0,
			views: e.views || 0
		};
	} );

	const df = {};
	docs.forEach( ( d ) => {
		Object.keys( d.tf ).forEach( ( t ) => {
			df[ t ] = ( df[ t ] || 0 ) + 1;
		} );
	} );

	docs.forEach( ( d ) => {
		let s = 0;
		const hits = [];
		Object.keys( w ).forEach( ( t ) => {
			if ( !d.tf[ t ] ) {
				return;
			}
			const v = w[ t ] * Math.log( ( N + 1 ) / df[ t ] ) * ( 1 + Math.log( d.tf[ t ] ) );
			s += v;
			hits.push( [ t, v ] );
		} );
		s = s / Math.pow( d.len + 20, 0.35 ); // Mitigate document length bias
		s += Math.min( d.hood, 3 ) * GRAPH_W; // Primary signal: adjacent link connectivity
		if ( d.linksHere ) {
			s *= 1.25;
		}
		if ( c.linked && c.linked.has( d.title ) ) {
			s *= 1.15;
		}
		if ( s > 0 && d.views > 0 ) {
			// Bounded popularity tie-breaker: avoids high-traffic trap overriding strong context
			s *= 1 + 0.05 * Math.min( 6, Math.log10( 1 + d.views ) );
		}
		d.score = s;
		d.words = hits.sort( ( x, y ) => y[ 1 ] - x[ 1 ] )
			.slice( 0, 5 )
			.map( ( h ) => surfaceMap[ h[ 0 ] ] || h[ 0 ] );
	} );

	docs.sort( ( x, y ) => y.score - x.score );

	if ( typeof window !== 'undefined' && window.DABFIXER_DEBUG ) {
		console.table( docs.map( ( d ) => ( {
			title: d.title,
			score: d.score.toFixed( 2 ),
			hood: d.hood,
			views: d.views,
			words: d.words.join( ' ' )
		} ) ) );
	}

	const best = docs[ 0 ];
	const second = docs[ 1 ];
	const margin = second ? ( best.score - second.score ) : best.score;

	return {
		best: best,
		poor: poor,
		confident: best.score >= MIN_SUGGEST &&
			( best.hood > 0 || best.words.length >= 2 ) &&
			( !second || second.score === 0 || ( best.score / second.score >= 1.25 && margin >= MIN_MARGIN ) )
	};
}
