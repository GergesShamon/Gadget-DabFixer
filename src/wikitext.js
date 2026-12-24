/**
 * src/wikitext.js — Wikitext parsing and link candidate locator.
 */

import { normTitle } from './titles.js';
import { getTplRe, getMarkerRe } from './config.js';
import { textAround } from './dom.js';
import { logger } from './logger.js';

/* ------------------------------------------------------------------ *
 * Wikitext cleanup
 * ------------------------------------------------------------------ */

/**
 * Masks regions that should not be treated as links (comments, nowiki, etc.)
 * while preserving character positions.
 * @param {string} t
 * @return {string}
 */
export function maskWikitext( t ) {
	return t.replace(
		/<!--[\s\S]*?-->|<(nowiki|pre|syntaxhighlight|source|math|code)\b[^>]*\/>|<(nowiki|pre|syntaxhighlight|source|math|code)\b[^>]*>[\s\S]*?<\/\2\s*>/gi,
		( m ) => m.replace( /[^\n]/g, ' ' )
	);
}

/**
 * Strips wikitext syntax (comments, refs, templates, link markup, HTML tags, quotes)
 * while leaving whitespace untouched.
 * @param {string} s
 * @return {string}
 */
function stripWt( s ) {
	let prev;
	let cleaned = s.replace( /<!--[\s\S]*?-->/g, '' )
		.replace( /<ref[^>]*\/>/gi, '' )
		.replace( /<ref[^>]*>[\s\S]*?<\/ref>/gi, '' );
	do {
		prev = cleaned;
		cleaned = cleaned.replace( /\{\{[^{}]*\}\}/g, '' );
	} while ( cleaned !== prev );

	return cleaned
		.replace( /\[\[(?:[^[\]|]*\|)?([^[\]]*)\]\]/g, '$1' )
		.replace( /\[https?:\/\/\S+\s+([^\]]*)\]/g, '$1' )
		.replace( /<[^>]+>/g, '' )
		.replace( /'{2,}/g, '' )
		.replace( /[[\]{}|]/g, '' );
}

/**
 * Strips wikitext syntax and removes all whitespace for alignment matching.
 * @param {string} s
 * @return {string}
 */
export function cleanWt( s ) {
	return stripWt( s ).replace( /\s+/g, '' );
}

/**
 * Renders wikitext into readable plain text by stripping markup and collapsing whitespace.
 * @param {string} s
 * @return {string}
 */
export function renderWt( s ) {
	return stripWt( s ).replace( /\s+/g, ' ' );
}

/**
 * Trims an orphan closing tag/comment at the start of a sliced wikitext fragment.
 * @param {string} s
 * @return {string}
 */
function trimLeadingFragment( s ) {
	let out = s;
	const commentClose = out.indexOf( '-->' );
	const commentOpen = out.indexOf( '<!--' );
	if ( commentClose !== -1 && ( commentOpen === -1 || commentClose < commentOpen ) ) {
		out = out.slice( commentClose + 3 );
	}
	const refClose = out.search( /<\/ref>/i );
	const refOpen = out.search( /<ref\b/i );
	if ( refClose !== -1 && ( refOpen === -1 || refClose < refOpen ) ) {
		out = out.slice( refClose + 6 );
	}
	return out;
}

/**
 * Trims an orphan opening tag/comment at the end of a sliced wikitext fragment.
 * @param {string} s
 * @return {string}
 */
function trimTrailingFragment( s ) {
	let out = s;
	const commentOpen = out.lastIndexOf( '<!--' );
	if ( commentOpen !== -1 && !out.includes( '-->', commentOpen ) ) {
		out = out.slice( 0, commentOpen );
	}
	const refOpen = out.search( /<ref\b(?![^>]*\/>)(?![\s\S]*<\/ref>)/i );
	if ( refOpen !== -1 ) {
		out = out.slice( 0, refOpen );
	}
	return out;
}

/**
 * Renders a readable wikitext excerpt centered on the matched candidate occurrence.
 * @param {string} text Full section or page wikitext
 * @param {Object} cand Matched candidate { start, end, full, target, label, kind, p1 }
 * @param {number} [maxChars=100] Max rendered characters before and after the candidate
 * @param {string} [fallbackLabel=''] Fallback display text for template candidates
 * @return {{before: string, label: string, after: string}}
 */
export function renderWtContext( text, cand, maxChars = 100, fallbackLabel = '' ) {
	const rawPad = Math.max( 400, maxChars * 4 );
	const rawBeforeStart = Math.max( 0, cand.start - rawPad );
	const rawAfterEnd = Math.min( text.length, cand.end + rawPad );

	const rawBefore = trimLeadingFragment( text.slice( rawBeforeStart, cand.start ) );
	const rawAfter = trimTrailingFragment( text.slice( cand.end, rawAfterEnd ) );

	let before = renderWt( rawBefore );
	let after = renderWt( rawAfter );

	const hasMoreBefore = rawBeforeStart > 0 || before.length > maxChars;
	const hasMoreAfter = rawAfterEnd < text.length || after.length > maxChars;

	if ( before.length > maxChars ) {
		before = before.slice( -maxChars ).replace( /^\s*\S+\s+/, '' );
	}
	if ( after.length > maxChars ) {
		after = after.slice( 0, maxChars ).replace( /\s+\S*$/, '' );
	}

	if ( hasMoreBefore ) {
		before = '…' + before;
	}
	if ( hasMoreAfter ) {
		after = after + '…';
	}

	let label;
	if ( cand.kind === 'template' ) {
		label = fallbackLabel || cand.p1 || renderWt( cand.full ).trim();
	} else {
		label = ( cand.label !== undefined && cand.label.trim() ) ?
			cand.label.trim() :
			cand.target.replace( /_/g, ' ' );
	}

	return { before, label, after };
}

/**
 * Builds a wikitext snippet centered on the matched candidate for server-side parsing.
 * Stops at paragraph boundaries when available, strips <ref> tags to avoid cite errors,
 * and wraps the candidate occurrence in a <mark> element.
 * @param {string} text Full section or page wikitext
 * @param {Object} cand Matched candidate { start, end, full }
 * @param {number} [maxChars=150] Max raw characters before and after the candidate
 * @return {{wikitext: string, hasMoreBefore: boolean, hasMoreAfter: boolean}}
 */
export function buildParseSnippet( text, cand, maxChars = 150 ) {
	let beforeStart = Math.max( 0, cand.start - maxChars );
	let afterEnd = Math.min( text.length, cand.end + maxChars );

	const prevBreak = text.lastIndexOf( '\n', cand.start - 1 );
	if ( prevBreak !== -1 && prevBreak >= beforeStart ) {
		beforeStart = prevBreak + 1;
	} else if ( beforeStart > 0 ) {
		const nextSpace = text.indexOf( ' ', beforeStart );
		if ( nextSpace !== -1 && nextSpace < cand.start ) {
			beforeStart = nextSpace + 1;
		}
	}

	const nextBreak = text.indexOf( '\n', cand.end );
	if ( nextBreak !== -1 && nextBreak <= afterEnd ) {
		afterEnd = nextBreak;
	} else if ( afterEnd < text.length ) {
		const prevSpace = text.lastIndexOf( ' ', afterEnd );
		if ( prevSpace !== -1 && prevSpace > cand.end ) {
			afterEnd = prevSpace;
		}
	}

	const cleanFrag = ( s ) => s
		.replace( /<!--[\s\S]*?-->/g, '' )
		.replace( /<ref[^>]*\/>/gi, '' )
		.replace( /<ref[^>]*>[\s\S]*?<\/ref>/gi, '' );

	const before = cleanFrag( trimLeadingFragment( text.slice( beforeStart, cand.start ) ) );
	const after = cleanFrag( trimTrailingFragment( text.slice( cand.end, afterEnd ) ) );
	const marked = '<mark class="dabfixer-ctx-mark">' + cand.full + '</mark>';

	return {
		wikitext: before + marked + after,
		hasMoreBefore: beforeStart > 0,
		hasMoreAfter: afterEnd < text.length
	};
}

/* ------------------------------------------------------------------ *
 * Section and link position detection
 * ------------------------------------------------------------------ */

/**
 * Determines the section containing the link from the closest preceding section edit link.
 * Returns { section, marker } or null if indeterminable (falling back to full page).
 * @param {HTMLAnchorElement} a
 * @return {{section: number, marker: Element|null}|null}
 */
export function sectionOf( a ) {
	let last = null;
	document.querySelectorAll( '#mw-content-text .mw-editsection' ).forEach( ( s ) => {
		if ( s.compareDocumentPosition( a ) & Node.DOCUMENT_POSITION_FOLLOWING ) {
			last = s;
		}
	} );
	if ( !last ) {
		return { section: 0, marker: null }; // Lead section
	}

	const link = last.querySelector( 'a[href*="section="]' );
	if ( !link ) {
		return null;
	}

	let url;
	try {
		url = new URL( link.href, location.href );
	} catch ( e ) {
		logger.warn( 'Malformed section edit link URL:', link.href, e );
		return null;
	}

	const sec = url.searchParams.get( 'section' );
	if ( !/^\d+$/.test( sec || '' ) ) {
		logger.warn( 'Non-numeric section index (likely transcluded template):', sec );
		return null; // Section from template (T-1 ...)
	}

	const title = url.searchParams.get( 'title' );
	if ( title && normTitle( title ) !== normTitle( mw.config.get( 'wgPageName' ) ) ) {
		logger.warn( 'Transcluded section heading ignored for page:', title );
		return null; // Transcluded section heading
	}

	return { section: Number( sec ), marker: last };
}

/**
 * Extracts visible text preceding and following the link in the DOM.
 * Uses raw (non-collapsed) whitespace for wikitext character alignment.
 * @param {HTMLAnchorElement} a
 * @return {{before: string, after: string}}
 */
export function domContext( a ) {
	return textAround( a, 40, false );
}

/* ------------------------------------------------------------------ *
 * Support for intended-meaning template (e.g. {{المقصود}} in Arabic)
 * ------------------------------------------------------------------ */

/**
 * Finds the marker element appended after the link by the template (if present).
 * @param {HTMLAnchorElement} a
 * @return {Element|null}
 */
export function findMarker( a ) {
	const markerRe = getMarkerRe();
	if ( !markerRe ) {
		return null;
	}

	let el = a;
	for ( let i = 0; i < 2 && el; i++ ) {
		const n = el.nextElementSibling;
		if ( n && markerRe.test( n.textContent ) ) {
			return n;
		}
		el = ( el.parentElement && el.parentElement.tagName === 'SPAN' ) ? el.parentElement : null;
	}
	return null;
}

/**
 * Parses template parameters: [first, second] (supports 1= and 2=).
 * @param {string} str Template body including leading pipe
 * @return {[string|undefined, string|undefined]}
 */
export function parseTplParams( str ) {
	const pos = [];
	const named = {};
	str.split( '|' ).slice( 1 ).forEach( ( part ) => {
		const m = /^\s*(\d+)\s*=([\s\S]*)$/.exec( part );
		if ( m ) {
			named[ m[ 1 ] ] = m[ 2 ].trim();
		} else if ( !/^[^=[]*=/.test( part ) ) {
			pos.push( part.trim() );
		}
	} );
	return [
		named[ 1 ] !== undefined ? named[ 1 ] : pos[ 0 ],
		named[ 2 ] !== undefined ? named[ 2 ] : pos[ 1 ]
	];
}

/* ------------------------------------------------------------------ *
 * Candidate search in wikitext and position resolution
 * ------------------------------------------------------------------ */

/**
 * Finds all potential occurrences matching title T in text ([[...]] links and {{المقصود}} templates).
 * @param {string} text Wikitext
 * @param {string} T    Normalized disambiguation title
 * @return {Array}
 */
export function findCandidates( text, T ) {
	const masked = maskWikitext( text );
	const re = /\[\[[ \t]*(:?)[ \t]*([^[\]|{}<>\n]+?)[ \t]*(?:\|([^[\]]*))?]]/g;
	const out = [];
	let m;

	while ( ( m = re.exec( masked ) ) ) {
		const targetRaw = m[ 2 ].split( '#' )[ 0 ];
		if ( normTitle( targetRaw ) !== T ) {
			continue;
		}
		let label;
		const pipe = m[ 0 ].indexOf( '|' );
		if ( pipe !== -1 ) {
			label = text.slice( m.index + pipe + 1, m.index + m[ 0 ].length - 2 );
		}
		out.push( {
			start: m.index,
			end: m.index + m[ 0 ].length,
			full: text.slice( m.index, m.index + m[ 0 ].length ),
			target: targetRaw.trim(),
			label: label
		} );
	}

	// Intended meaning template (e.g. {{المقصود|Page|Label}} in Arabic)
	const tplRe = getTplRe();
	if ( tplRe ) {
		let tm;
		tplRe.lastIndex = 0;
		while ( ( tm = tplRe.exec( masked ) ) ) {
			const ps = parseTplParams( tm[ 0 ].replace( /^\{\{[^|}]*/, '' ).replace( /\}\}$/, '' ) );
			const hit = ps.some( ( p ) => p && normTitle( p.split( '#' )[ 0 ] ) === T );
			if ( hit ) {
				out.push( {
					kind: 'template',
					start: tm.index,
					end: tm.index + tm[ 0 ].length,
					full: text.slice( tm.index, tm.index + tm[ 0 ].length ),
					target: T,
					label: undefined,
					p1: ps[ 0 ] || ''
				} );
			}
		}
	}

	return out.sort( ( x, y ) => x.start - y.start );
}

/** Length of common suffix between two strings */
function commonSuffix( a, b ) {
	let i = 0;
	while ( i < a.length && i < b.length && a[ a.length - 1 - i ] === b[ b.length - 1 - i ] ) {
		i++;
	}
	return i;
}

/** Length of common prefix between two strings */
function commonPrefix( a, b ) {
	let i = 0;
	while ( i < a.length && i < b.length && a[ i ] === b[ i ] ) {
		i++;
	}
	return i;
}

/**
 * Chooses the best candidate match by comparing surrounding context,
 * breaking ties by DOM link index.
 * @param {string} text
 * @param {Array}  cands
 * @param {{before: string, after: string}} ctx
 * @param {number} domIndex Index of clicked link among identical links in DOM
 * @return {{cand: Object, ambiguous: boolean}}
 */
export function pickCandidate( text, cands, ctx, domIndex ) {
	cands.forEach( ( c, i ) => {
		const before = cleanWt( text.slice( Math.max( 0, c.start - 400 ), c.start ) ).slice( -40 );
		const after = cleanWt( text.slice( c.end, c.end + 400 ) ).slice( 0, 40 );
		let afterScore = 0;
		for ( let off = 0; off <= 8; off++ ) {
			afterScore = Math.max( afterScore, commonPrefix( ctx.after, after.slice( off ) ) );
		}
		c.score = commonSuffix( ctx.before, before ) + afterScore;
		c.dist = Math.abs( i - domIndex );
	} );

	const sorted = cands.slice().sort( ( x, y ) => ( y.score - x.score ) || ( x.dist - y.dist ) );

	return {
		cand: sorted[ 0 ],
		ambiguous: sorted.length > 1 && ( sorted[ 0 ].score - sorted[ 1 ].score ) < 3
	};
}
