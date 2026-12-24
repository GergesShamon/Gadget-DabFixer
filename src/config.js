/**
 * src/config.js — Configuration constants, shared runtime state, and caches.
 */

import pkg from '../package.json';
import { msg, setLang } from './i18n.js';

// ---- Constants ----
export const VERSION = pkg.version;
export const USER_AGENT = `DabFixer/${ VERSION } (https://github.com/GergesShamon/Gadget-DabFixer)`;
export const STORAGE_KEY = 'dabfixer-enabled';
export const MIN_SCORE = 6; // Minimum match score accepted when editing by section
export const GRAPH_W = 1.5; // Weight per adjacent link reached by candidate (up to 3)
export const MIN_SUGGEST = 1; // Minimum score required to accept a suggestion
export const MIN_MARGIN = 0.5; // Minimum margin between top two candidates for confident suggestion

// ---- Runtime language (set by init() via setWikiLang) ----
/** Active wiki language code, e.g. 'ar' or 'en'. Defaults to 'ar' for backward compatibility. */
export let WIKI_LANG = 'ar';

/**
 * Sets the active wiki language. Called once from init() before any language-gated code runs.
 * Synchronizes with i18n message store.
 * @param {string} code Language code, e.g. 'ar' or 'en'
 */
export function setWikiLang( code ) {
	WIKI_LANG = code;
	setLang( code );
}

// ---- Language-configurable template and marker support ----

/**
 * Returns a fresh RegExp for matching disambiguation-needed template occurrences.
 * Reads template names from i18n message 'dabfixer-tpl-intended' (e.g. {{المقصود}} in Arabic).
 * Returns null if disabled or not configured for the active language.
 * @return {RegExp|null}
 */
export function getTplRe() {
	const raw = msg( 'dabfixer-tpl-intended' );
	if ( !raw || raw === '-' || raw === 'dabfixer-tpl-intended' ) {
		return null;
	}
	const names = raw.split( ',' )
		.map( ( s ) => s.trim() )
		.filter( Boolean )
		.map( ( s ) => s.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ).replace( /[ _]+/g, '[ _]' ) );
	if ( !names.length ) {
		return null;
	}
	return new RegExp(
		'\\{\\{[ \\t]*(?:' + names.join( '|' ) + ')[ \\t]*((?:\\|[^{}]*)?)\\}\\}', 'g'
	);
}

/**
 * Builds the marker RegExp from the i18n message 'dabfixer-tpl-marker'.
 * The marker is the symbol appended after the link by the intended-meaning template
 * (e.g. [؟] in Arabic). Returns null if disabled or not configured.
 * @param {boolean} anchored If true, the regex is anchored at both ends
 *   (used for marker detection). If false, it anchors only at the start
 *   (used for stripping a leading marker from context text).
 * @return {RegExp|null}
 */
function buildMarkerRe( anchored = false ) {
	const raw = msg( 'dabfixer-tpl-marker' );
	if ( !raw || raw === '-' || raw === 'dabfixer-tpl-marker' ) {
		return null;
	}
	const escaped = raw.split( '|' )
		.map( ( s ) => s.trim().replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ) )
		.filter( Boolean )
		.join( '|' );
	if ( !escaped ) {
		return null;
	}
	return new RegExp( '^\\s*\\[?\\s*(?:' + escaped + ')\\s*\\]?\\s*' + ( anchored ? '$' : '' ) );
}

/**
 * Returns the RegExp that matches the marker appended after the link by the template.
 * Reads marker symbol from i18n message 'dabfixer-tpl-marker' (e.g. [؟] in Arabic).
 * Returns null if disabled or not configured for the active language.
 * @return {RegExp|null}
 */
export function getMarkerRe() {
	return buildMarkerRe( true );
}

/**
 * Strips the template marker from the beginning of context text.
 * Reads marker text from i18n message 'dabfixer-tpl-marker'.
 * @param {string} str
 * @return {string}
 */
export function stripMarker( str ) {
	const re = buildMarkerRe( false );
	if ( !re ) {
		return str;
	}
	return str.replace( re, '' );
}

/**
 * Returns a RegExp for matching disambiguation entry templates on dab pages.
 * Reads template names from i18n message 'dabfixer-tpl-entry' (e.g. {{وصف صفحة توضيح}} and {{وصت}} in Arabic).
 * Returns null if disabled or not configured for the active language.
 * @return {RegExp|null}
 */
export function getEntryTplRe() {
	const raw = msg( 'dabfixer-tpl-entry' );
	if ( !raw || raw === '-' || raw === 'dabfixer-tpl-entry' ) {
		return null;
	}
	const names = raw.split( ',' )
		.map( ( s ) => s.trim() )
		.filter( Boolean )
		.map( ( s ) => s.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ).replace( /[ _]+/g, '[ _]' ) );
	if ( !names.length ) {
		return null;
	}
	return new RegExp(
		'\\{\\{[ \\t]*(?:' + names.join( '|' ) +
		')[ \\t]*\\|[ \\t]*(?:1[ \\t]*=[ \\t]*)?([^{}|\\n]+?)[ \\t]*(?:\\|[^{}]*)?\\}\\}'
	);
}

// ---- Mutable state (single gadget instance per page) ----
export const state = {
	busy: false, // Dialog currently open or preparing
	saving: false, // Save operation in progress in the background
	pendingSave: Promise.resolve()
};

// ---- Caches ----
export const dabCache = new Map(); // Normalized title -> boolean (is disambiguation page?)
export const entriesCache = new Map(); // Dab page title -> Promise resolving to candidate entries
export const profilesCache = new Map(); // Dab page title -> Promise resolving to candidate profiles
