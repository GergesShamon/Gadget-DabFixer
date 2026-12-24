/**
 * src/i18n.js — Internationalization message store using mw.messages.
 *
 * Usage:
 *   import { msg, setLang } from './i18n.js';
 *   setLang( mw.config.get( 'wgContentLanguage' ) );  // called once from init()
 *   msg( 'dabfixer-portlet-label' )
 *   msg( 'dabfixer-edit-summary', 'Foo', 'Bar' )       // $1/$2 substitution
 */

/* global require */

/** Active language code — set by setLang() before first msg() call */
let lang = 'ar';

/**
 * Strips metadata keys (e.g. @metadata) from a messages JSON object.
 *
 * @param {Object} data
 * @return {Object}
 */
function clean( data ) {
	const result = {};
	for ( const key in data ) {
		if ( !key.startsWith( '@' ) ) {
			result[ key ] = data[ key ];
		}
	}
	return result;
}

const req = require.context( '../i18n', false, /^\.\/(?!qqq\.json$)[^/]+\.json$/ );
const messages = {};

/**
 * Loads and caches messages for all discovered language files in ../i18n.
 */
function loadAll() {
	req.keys().forEach( ( file ) => {
		const langCode = file.slice( 2, -5 );
		if ( langCode !== 'qqq' && !messages[ langCode ] ) {
			messages[ langCode ] = clean( req( file ) );
		}
	} );
}

loadAll();

/**
 * Returns the fallback language code: 'en' if bundled, otherwise the first available language.
 * This ensures single-language builds fall back to their bundled language instead of a missing 'en'.
 *
 * @return {string}
 */
function getFallbackLang() {
	if ( messages.en ) {
		return 'en';
	}
	const available = Object.keys( messages );
	return available.length ? available[ 0 ] : 'en';
}

/**
 * Loads messages into mw.messages map.
 * Loads fallback messages first, then overrides with active language messages.
 */
function loadMessages() {
	if ( typeof mw !== 'undefined' && mw.messages ) {
		const fallback = getFallbackLang();
		if ( messages[ fallback ] ) {
			mw.messages.set( messages[ fallback ] );
		}
		if ( lang !== fallback && messages[ lang ] ) {
			mw.messages.set( messages[ lang ] );
		}
	}
}

/**
 * Sets the active language for all subsequent msg() calls and loads
 * corresponding messages into mw.messages.
 * Falls back to 'en' (or the sole bundled language) for unknown language codes.
 * Called once from init() before any msg() use.
 *
 * @param {string} langCode e.g. 'ar' or 'en'
 */
export function setLang( langCode ) {
	if ( !messages[ langCode ] ) {
		loadAll();
	}
	lang = messages[ langCode ] ? langCode : getFallbackLang();
	loadMessages();
}

/**
 * Returns a localized message string with optional $1, $2 placeholder substitution.
 * Uses mw.msg/mw.message when available in mw.messages, falling back to
 * the key itself when no message is found.
 *
 * @param {string} key Message key
 * @param {...string} params Values substituted for placeholders in order
 * @return {string}
 */
export function msg( key, ...params ) {
	if ( typeof mw !== 'undefined' && mw.messages && mw.messages.exists( key ) ) {
		if ( typeof mw.msg === 'function' ) {
			return mw.msg( key, ...params );
		}
		if ( typeof mw.message === 'function' ) {
			return mw.message( key, ...params ).text();
		}
	}
	const fallback = getFallbackLang();
	const bucket = messages[ lang ] || messages[ fallback ];
	let text = ( typeof mw !== 'undefined' && mw.messages && mw.messages.get( key ) ) ||
		( bucket && bucket[ key ] ) ||
		( messages[ fallback ] && messages[ fallback ][ key ] ) ||
		key;
	params.forEach( ( p, idx ) => {
		text = text.replace( new RegExp( '\\$' + ( idx + 1 ), 'g' ), () => p );
	} );
	return text;
}

// Initial registration of messages into mw.messages if mw is available
loadMessages();
