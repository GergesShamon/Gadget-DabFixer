/**
 * src/titles.js — Utilities for normalizing titles and extracting targets from <a> elements.
 */

import { logger } from './logger.js';

/**
 * Normalizes a Wikipedia page title to standard form.
 * @param {string} s
 * @return {string|null}
 */
export function normTitle( s ) {
	if ( s === null || s === undefined ) {
		return null;
	}
	try {
		const str = String( s ).replace( /_/g, ' ' ).trim();
		if ( !str ) {
			return null;
		}
		const t = mw.Title.newFromText( str );
		return t ? t.getPrefixedText() : null;
	} catch ( e ) {
		logger.warn( 'Error normalizing title:', s, e );
		return null;
	}
}

/**
 * Extracts target page title from an <a> element.
 * Returns the normalized title or null if not a valid local internal link.
 * @param {HTMLAnchorElement} a
 * @return {string|null}
 */
export function titleFromLink( a ) {
	let url;
	try {
		url = new URL( a.href, location.href );
	} catch ( e ) {
		logger.warn( 'Invalid link URL:', a && a.href, e );
		return null;
	}
	if ( url.origin !== location.origin ) {
		return null;
	}

	const prefix = mw.config.get( 'wgArticlePath' ).replace( '$1', '' );
	let t = null;

	if ( url.pathname.indexOf( prefix ) === 0 && !url.search ) {
		try {
			t = decodeURIComponent( url.pathname.slice( prefix.length ) );
		} catch ( e ) {
			logger.warn( 'Failed to decode URI component for link pathname:', url.pathname, e );
			return null;
		}
	} else if (
		url.pathname === mw.config.get( 'wgScript' ) &&
		url.searchParams.has( 'title' ) &&
		[ ...url.searchParams.keys() ].every( ( k ) => k === 'title' )
	) {
		t = url.searchParams.get( 'title' );
	}

	return t ? normTitle( t ) : null;
}
