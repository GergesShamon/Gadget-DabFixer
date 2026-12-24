/**
 * src/init.js — Initialization: CSS, toolbox portlet, event handlers, and hook registration.
 *
 * All code inside init() executes after mw.loader.using() resolves, ensuring mw, OO, and $ are safe to use.
 */

import { USER_AGENT, STORAGE_KEY, MIN_SCORE, state, dabCache, setWikiLang, stripMarker } from './config.js';
import { initApi, checkTitles, getEntries, getProfiles, fetchWikitext } from './api.js';
import { titleFromLink } from './titles.js';
import {
	sectionOf, domContext,
	findCandidates, findMarker, pickCandidate
} from './wikitext.js';
import { htmlContextAround } from './dom.js';
import { buildSuggestCtx } from './suggest.js';
import { setupDialog, startSave } from './dialog.js';
import { msg, setLang } from './i18n.js';
import { logger } from './logger.js';

const STYLES = `
body.dabfixer-on a.dabfixer-link {
	background: rgba(255, 204, 0, 0.28);
	border-bottom: 1px dashed #b32424;
	cursor: pointer;
}
.dabfixer-badge {
	background: #d5fdf4;
	color: #096450;
	border: 1px solid #14866d;
	border-radius: 2px;
	padding: 0 0.4em;
	margin-inline-start: 0.6em;
	font-size: 85%;
}
a.dabfixer-saving {
	opacity: 0.55;
	cursor: progress;
}
.dabfixer-context {
	white-space: normal;
	line-height: 1.5;
}
.dabfixer-context p {
	display: inline;
	margin: 0;
}
`;

/* ------------------------------------------------------------------ *
 * Link detection and highlighting
 * ------------------------------------------------------------------ */

/**
 * Checks whether DabFixer is currently enabled (persisted in localStorage).
 * @return {boolean}
 */
export function isEnabled() {
	return mw.storage.get( STORAGE_KEY ) !== '0';
}

/**
 * Scans links in article content and adds class=dabfixer-link to disambiguation targets.
 * @param {jQuery} $content
 */
export function markLinks( $content ) {
	const found = [];
	$content.find( 'a[href]' ).each( function () {
		const a = this;
		if (
			$( a ).is( '.new, .external, .image, .mw-file-description, .mw-selflink, .mw-editsection a' ) ||
			$( a ).closest( '.navbox, .mw-editsection, #toc, .toc, .mw-heading' ).length
		) {
			return;
		}
		const title = titleFromLink( a );
		if ( !title ) {
			return;
		}
		const t = mw.Title.newFromText( title );
		if ( !t || t.getNamespaceId() !== 0 ) {
			return;
		}
		found.push( { a: a, title: title } );
	} );

	if ( found.length ) {
		checkTitles( found.map( ( f ) => f.title ) ).then( () => {
			found.forEach( ( f ) => {
				if ( dabCache.get( f.title ) ) {
					f.a.classList.add( 'dabfixer-link' );
					f.a.dataset.dabTitle = f.title;
				}
			} );
		} ).catch( ( e ) => {
			logger.error( 'Failed to check disambiguation titles:', e );
			mw.log.warn( 'DabFixer: Failed to check titles', e );
		} );
	}
}

/* ------------------------------------------------------------------ *
 * Click event handling
 * ------------------------------------------------------------------ */

/**
 * Dependencies required by openFor/openForInner, created once in init().
 * @typedef {Object} OpenDeps
 * @property {OO.ui.WindowManager} windowManager
 * @property {Function} DabDialog
 */

/**
 * Opens the disambiguation dialog for a clicked link. Guards against concurrent opens.
 * @param {HTMLAnchorElement} a Clicked anchor element
 * @param {OpenDeps} deps
 */
export async function openFor( a, deps ) {
	if ( state.busy ) {
		return;
	}
	state.busy = true;
	try {
		await openForInner( a, deps );
	} catch ( e ) {
		state.busy = false;
		logger.error( 'Error opening disambiguation dialog:', e );
		mw.log.warn( 'DabFixer', e );
		mw.notify( msg( 'dabfixer-error-generic' ), { type: 'error' } );
	}
}

/**
 * Core logic for opening the disambiguation dialog: prefetch entries/profiles,
 * locate the link in wikitext, build the suggestion context, and open the dialog.
 * @param {HTMLAnchorElement} a Clicked anchor element
 * @param {OpenDeps} deps
 */
export async function openForInner( a, deps ) {
	const T = a.dataset.dabTitle;
	getEntries( T ).catch( ( e ) => {
		logger.warn( 'Failed to prefetch candidate entries:', e );
	} ); // Fetch candidate entries in parallel with wikitext
	getProfiles( T ).catch( ( e ) => {
		logger.warn( 'Failed to prefetch candidate profiles:', e );
	} ); // Fetch candidate profiles in parallel

	// Check if link originates from {{المقصود}} template (followed by [؟])
	const tplMarker = findMarker( a );
	const tplMode = !!tplMarker;

	if ( state.saving ) {
		mw.notify( msg( 'dabfixer-wait-save' ) );
		await state.pendingSave;
	}

	const all = Array.from( document.querySelectorAll( '#mw-content-text a.dabfixer-link' ) )
		.filter( ( x ) => x.dataset.dabTitle === T && !!findMarker( x ) === tplMode );
	const ctx = domContext( a );
	if ( tplMode ) {
		ctx.after = stripMarker( ctx.after ); // Ignore template marker in after-context
	}
	const ctxLen = ctx.before.length + ctx.after.length;

	/**
	 * Fetches wikitext (section or full page) and locates the target link within it.
	 * @param {number|undefined} sectionNo
	 * @param {Element|null} marker
	 * @return {Promise<{stale: boolean}|{empty: boolean}|{rev: Object, section: number|undefined, pick: Object}>}
	 */
	async function locate( sectionNo, marker ) {
		const rev = await fetchWikitext( sectionNo );
		if ( rev.revid !== mw.config.get( 'wgCurRevisionId' ) ) {
			logger.warn(
				'Stale page revision detected: fetched revision',
				rev.revid,
				'does not match current revision',
				mw.config.get( 'wgCurRevisionId' )
			);
			return { stale: true };
		}
		const list = all.filter( ( x ) => !marker ||
			( marker.compareDocumentPosition( x ) & Node.DOCUMENT_POSITION_FOLLOWING ) );
		const cands = findCandidates( rev.text, T ).filter( ( c ) => ( c.kind === 'template' ) === tplMode );
		if ( !cands.length ) {
			logger.warn( 'No matching link candidates found in wikitext for title:', T );
			return { empty: true };
		}
		return {
			rev: rev,
			section: sectionNo,
			pick: pickCandidate( rev.text, cands, ctx, list.indexOf( a ) )
		};
	}

	let res = null;
	try {
		const sec = sectionOf( a );
		if ( sec ) {
			res = await locate( sec.section, sec.marker ).catch( () => null );
			// Fall back to full page if not found in section or match score is too low
			if ( res && ( res.empty || ( res.pick && ctxLen >= 12 && res.pick.cand.score < MIN_SCORE ) ) ) {
				res = null;
			}
		}
		if ( !res ) {
			res = await locate( undefined, null );
		}
	} catch ( e ) {
		logger.error( 'Failed to fetch wikitext:', e );
		mw.notify( msg( 'dabfixer-error-fetch' ), { type: 'error' } );
		state.busy = false;
		return;
	}

	if ( res.stale ) {
		logger.warn( 'Aborting dialog open because page revision is stale.' );
		OO.ui.alert( msg( 'dabfixer-stale-page' ) );
		state.busy = false;
		return;
	}
	if ( res.empty ) {
		logger.warn( 'Aborting dialog open because target link was not found in wikitext for title:', T );
		OO.ui.alert( msg( 'dabfixer-link-not-found' ) );
		state.busy = false;
		return;
	}

	const pick = res.pick;
	if ( pick.ambiguous ) {
		logger.warn( 'Ambiguous candidate link match detected in wikitext for title:', T );
	}
	let defaultLabel;
	if ( pick.cand.kind === 'template' ) {
		defaultLabel = a.textContent.trim() || pick.cand.p1;
	} else {
		defaultLabel = ( pick.cand.label !== undefined && pick.cand.label.trim() ) ?
			pick.cand.label.trim() :
			pick.cand.target.replace( /_/g, ' ' ).replace( /\s*\([^)]*\)\s*$/, '' );
	}

	const sctx = buildSuggestCtx( a, defaultLabel, T );
	const domContextHtml = pick.ambiguous ? null : htmlContextAround( a, 150 );

	const winData = {
		T: T,
		text: res.rev.text,
		revid: res.rev.revid,
		section: res.section,
		cand: pick.cand,
		ambiguous: pick.ambiguous,
		defaultLabel: defaultLabel,
		domContextHtml: domContextHtml,
		sctx: sctx,
		marker: tplMarker
	};

	const win = new deps.DabDialog();
	deps.windowManager.addWindows( [ win ] );
	deps.windowManager.openWindow( win, winData ).closed.then( ( choice ) => {
		state.busy = false;
		deps.windowManager.clearWindows();
		if ( choice && choice.chosen ) {
			startSave( a, winData, choice );
		}
	} );
}

/* ------------------------------------------------------------------ *
 * Main initialization entry point
 * ------------------------------------------------------------------ */

/**
 * Entry point: configures language/API, builds UI, and registers event handlers.
 */
export function init() {
	const langCode = mw.config.get( 'wgContentLanguage' ) || 'en';
	setLang( langCode );
	setWikiLang( langCode );

	const api = new mw.Api( { userAgent: USER_AGENT } );
	initApi( api );

	const windowManager = new OO.ui.WindowManager();
	$( document.body ).append( windowManager.$element );

	const DabDialog = setupDialog();

	/* ------------------------------------------------------------------ *
	 * UI setup: CSS styles, toolbox portlet, event listeners
	 * ------------------------------------------------------------------ */

	mw.util.addCSS( STYLES );
	$( document.body ).toggleClass( 'dabfixer-on', isEnabled() );

	const portlet = mw.util.addPortletLink( 'p-tb', '#', msg( 'dabfixer-portlet-label' ), 't-dabfixer' );
	if ( portlet ) {
		$( portlet ).on( 'click', ( e ) => {
			e.preventDefault();
			const on = !isEnabled();
			mw.storage.set( STORAGE_KEY, on ? '1' : '0' );
			$( document.body ).toggleClass( 'dabfixer-on', on );
			mw.notify( on ? msg( 'dabfixer-enabled' ) : msg( 'dabfixer-disabled' ) );
		} );
	} else {
		logger.warn( 'Failed to create toolbox portlet link in p-tb.' );
	}

	window.addEventListener( 'beforeunload', ( e ) => {
		if ( state.saving ) {
			e.preventDefault();
			e.returnValue = '';
		}
	} );

	// Pre-fetch candidate entries on link hover
	$( document ).on( 'mouseover', '#mw-content-text a.dabfixer-link', function () {
		if ( isEnabled() && this.dataset.dabTitle ) {
			getEntries( this.dataset.dabTitle ).catch( ( e ) => {
				logger.warn( 'Failed to prefetch candidate entries on hover:', e );
			} );
		}
	} );

	$( document ).on( 'click', '#mw-content-text a.dabfixer-link', function ( e ) {
		if ( !isEnabled() || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey ) {
			return;
		}
		e.preventDefault();
		openFor( this, { windowManager, DabDialog } );
	} );

	mw.hook( 'wikipage.content' ).add( markLinks );
}
