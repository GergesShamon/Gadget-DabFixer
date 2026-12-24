/**
 * src/dialog.js — OOUI dialog and background save handling.
 *
 * setupDialog() must be invoked from init() after oojs-ui is loaded,
 * since OO.inheritClass requires OO to be present in the runtime.
 */

import { state } from './config.js';
import { getEntries, getProfiles, fetchNeighborHits, parseWikitext, api } from './api.js';
import { suggestBest, shorten } from './suggest.js';
import { renderWtContext, buildParseSnippet } from './wikitext.js';
import { msg } from './i18n.js';
import { logger } from './logger.js';

/**
 * Creates and returns the DabDialog class constructor.
 * Invoked once from init() after mw.loader.using() resolves.
 *
 * @return {Function} DabDialog
 */
export function setupDialog() {

	function DabDialog( config ) {
		DabDialog.super.call( this, config );
	}
	OO.inheritClass( DabDialog, OO.ui.ProcessDialog );

	DabDialog.static.name = 'dabFixerDialog';
	DabDialog.static.title = msg( 'dabfixer-dialog-title' );
	DabDialog.static.size = 'large';
	DabDialog.static.actions = [
		{ action: 'save', label: msg( 'dabfixer-action-save' ), flags: [ 'primary', 'progressive' ], disabled: true },
		{ label: msg( 'dabfixer-action-cancel' ), flags: [ 'safe', 'close' ] }
	];

	DabDialog.prototype.initialize = function () {
		DabDialog.super.prototype.initialize.call( this );

		this.panel = new OO.ui.PanelLayout( { padded: true, expanded: false } );

		this.contextLabel = new OO.ui.LabelWidget();
		this.warning = new OO.ui.MessageWidget( {
			type: 'warning',
			label: msg( 'dabfixer-warning-ambiguous' )
		} ).toggle( false );

		this.filterInput = new OO.ui.TextInputWidget( { placeholder: msg( 'dabfixer-filter-placeholder' ) } );
		this.select = new OO.ui.RadioSelectWidget();
		this.$listBox = $( '<div>' )
			.css( { maxHeight: '260px', overflowY: 'auto', border: '1px solid #c8ccd1', borderRadius: '2px' } )
			.append( this.select.$element );

		this.hint = new OO.ui.MessageWidget( { type: 'notice', inline: true } ).toggle( false );

		const listWidget = new OO.ui.Widget();
		listWidget.$element.append( this.$listBox, this.hint.$element.css( 'margin-top', '0.5em' ) );

		this.labelInput = new OO.ui.TextInputWidget();
		this.summaryInput = new OO.ui.TextInputWidget();

		const fieldset = new OO.ui.FieldsetLayout( {
			items: [
				new OO.ui.FieldLayout( this.contextLabel, { label: msg( 'dabfixer-field-context' ), align: 'top' } ),
				new OO.ui.FieldLayout( this.filterInput, { align: 'top' } ),
				new OO.ui.FieldLayout( listWidget, { label: msg( 'dabfixer-field-select' ), align: 'top' } ),
				new OO.ui.FieldLayout( this.labelInput, { label: msg( 'dabfixer-field-label' ), align: 'top' } ),
				new OO.ui.FieldLayout( this.summaryInput, { label: msg( 'dabfixer-field-summary' ), align: 'top' } )
			]
		} );
		this.panel.$element.append( this.warning.$element.css( 'margin-bottom', '1em' ), fieldset.$element );
		this.$body.append( this.panel.$element );

		this.filterInput.on( 'change', ( value ) => {
			const q = value.trim().toLowerCase();
			this.select.items.forEach( ( item ) => {
				item.toggle( !q || item.searchText.includes( q ) );
			} );
			this.updateSize();
		} );
		this.select.on( 'select', () => {
			const item = this.select.findSelectedItem();
			this.actions.setAbilities( { save: !!item } );
			if ( item ) {
				this.summaryInput.setValue(
					msg( 'dabfixer-edit-summary', this.dabData.T, item.getData() )
				);
			}
		} );
	};

	/** Runs candidate suggestion in the background without blocking manual selection */
	DabDialog.prototype.runSuggestion = function ( entries ) {
		const data = this.dabData;
		if ( entries.length < 2 ) {
			return;
		}
		this.hint.setLabel( msg( 'dabfixer-hint-analyzing' ) ).toggle( true );
		this.updateSize();
		Promise.all( [
			getProfiles( data.T ),
			fetchNeighborHits( entries, data.sctx.neighbors )
		] ).then( ( r ) => {
			if ( !this.isOpened() ) {
				return;
			}
			this.applySuggestion( suggestBest( entries, r[ 0 ], data.sctx, r[ 1 ] ) );
		} ).catch( ( e ) => {
			logger.warn( 'Failed to compute candidate suggestions:', e );
			this.hint.toggle( false );
			this.updateSize();
		} );
	};

	DabDialog.prototype.applySuggestion = function ( r ) {
		if ( !r ) {
			this.hint.toggle( false );
			this.updateSize();
			return;
		}
		const src = r.poor ?
			msg( 'dabfixer-hint-poor' ) :
			msg( 'dabfixer-hint-context' );
		const item = this.select.items.find( ( i ) => i.getData() === r.best.title );
		if ( r.confident && item ) {
			item.$label.append( $( '<span>' ).addClass( 'dabfixer-badge' ).text( msg( 'dabfixer-badge-suggested' ) ) );
			if ( !this.select.findSelectedItem() ) {
				this.select.selectItem( item );
				try {
					OO.ui.Element.static.scrollIntoView(
						item.$element[ 0 ],
						{ scrollContainer: this.$listBox[ 0 ] }
					);
				} catch ( e ) {
					// Ignore scrolling errors if item is detached
				}
			}
			const why = [];
			if ( r.best.words.length ) {
				why.push( msg( 'dabfixer-why-words', r.best.words.join( msg( 'dabfixer-comma-separator' ) ) ) );
			}
			if ( r.best.hood ) {
				why.push( msg( 'dabfixer-why-hood', String( Math.round( r.best.hood ) ) ) );
			}
			this.hint.setLabel( msg( 'dabfixer-hint-suggested', r.best.title, why.join( ' + ' ), src ) );
		} else {
			this.hint.setLabel( msg( 'dabfixer-hint-no-suggestion', src ) );
		}
		this.hint.toggle( true );
		this.updateSize();
	};

	DabDialog.prototype.getBodyHeight = function () {
		return this.panel.$element.outerHeight( true );
	};

	DabDialog.prototype.getSetupProcess = function ( data ) {
		return DabDialog.super.prototype.getSetupProcess.call( this, data ).next( () => {
			this.dabData = data;
			this.select.clearItems();
			this.filterInput.setValue( '' );
			this.hint.toggle( false );
			this.actions.setAbilities( { save: false } );

			if ( !data.ambiguous && data.domContextHtml ) {
				const dctx = data.domContextHtml;
				const $box = $( '<div>' ).addClass( 'dabfixer-context' ).attr( 'dir', 'auto' );
				if ( dctx.hasMoreBefore ) {
					$box.append( document.createTextNode( '…' ) );
				}
				$box.append( dctx.before );
				$box.append( $( '<mark>' ).addClass( 'dabfixer-ctx-mark' ).text( dctx.label ) );
				$box.append( dctx.after );
				if ( dctx.hasMoreAfter ) {
					$box.append( document.createTextNode( '…' ) );
				}
				$box.find( 'a' ).attr( { target: '_blank', rel: 'noopener noreferrer' } );
				this.contextLabel.setLabel( $box );
			} else {
				const ctx = renderWtContext( data.text, data.cand, 100, data.defaultLabel );
				this.contextLabel.setLabel(
					$( '<div>' ).addClass( 'dabfixer-context' ).attr( 'dir', 'auto' )
						.append(
							document.createTextNode( ctx.before ),
							$( '<mark>' ).addClass( 'dabfixer-ctx-mark' ).text( ctx.label ),
							document.createTextNode( ctx.after )
						)
				);
				const snippet = buildParseSnippet( data.text, data.cand, 150 );
				parseWikitext( snippet.wikitext ).then( ( html ) => {
					if ( !this.isOpened() || !html ) {
						return;
					}
					const $parsed = $( '<div>' ).html( html );
					const $inner = $parsed.find( '.mw-parser-output' );
					const $content = $inner.length ? $inner : $parsed;
					$content.find( '.mw-editsection, sup.reference, style, script' ).remove();
					$content.find( 'a' ).attr( { target: '_blank', rel: 'noopener noreferrer' } );
					const $box = $( '<div>' ).addClass( 'dabfixer-context' ).attr( 'dir', 'auto' );
					if ( snippet.hasMoreBefore ) {
						$box.append( document.createTextNode( '…' ) );
					}
					$box.append( $content.contents() );
					if ( snippet.hasMoreAfter ) {
						$box.append( document.createTextNode( '…' ) );
					}
					this.contextLabel.setLabel( $box );
					this.updateSize();
				} ).catch( ( e ) => {
					logger.warn( 'Failed to render wikitext context preview:', e );
				} );
			}
			this.warning.toggle( data.ambiguous );
			this.labelInput.setValue( data.defaultLabel );
			this.summaryInput.setValue( msg( 'dabfixer-edit-summary-initial', data.T ) );

			this.pushPending();
			getEntries( data.T ).then( ( entries ) => {
				const items = entries.map( ( p ) => {
					const $label = $( '<span>' ).append( $( '<b>' ).text( p.title ) );
					if ( p.description ) {
						$label.append( $( '<span>' )
							.css( { color: '#54595d', marginInlineStart: '0.6em' } )
							.text( '— ' + p.description ) );
					}
					if ( p.extract && p.extract !== p.description ) {
						$label.append( $( '<div>' )
							.css( { color: '#72777d', fontSize: '90%', marginTop: '0.2em' } )
							.text( shorten( p.extract, 140 ) ) );
					}
					const item = new OO.ui.RadioOptionWidget( { data: p.title, label: $label } );
					item.searchText = (
						p.title + ' ' + ( p.description || '' ) + ' ' + ( p.extract || '' )
					).toLowerCase();
					return item;
				} );
				this.select.addItems( items );
				if ( !items.length ) {
					logger.warn( 'Disambiguation page has no candidate entries for title:', data.T );
					this.showErrors(
						new OO.ui.Error( msg( 'dabfixer-error-no-entries' ), { recoverable: false } )
					);
				} else {
					this.runSuggestion( entries );
				}
			} ).catch( ( e ) => {
				logger.error( 'Failed to fetch candidate entries for dialog:', e );
				this.showErrors( new OO.ui.Error( msg( 'dabfixer-error-fetch-entries' ), { recoverable: false } ) );
			} ).finally( () => {
				this.popPending();
				this.updateSize();
			} );
		}, this );
	};

	/** When 'save' action triggered, dialog closes immediately with selection and saves in background */
	DabDialog.prototype.getActionProcess = function ( action ) {
		if ( action === 'save' ) {
			return new OO.ui.Process( () => {
				const item = this.select.findSelectedItem();
				if ( !item ) {
					logger.warn( 'Save action triggered without candidate selection.' );
					return $.Deferred().reject( new OO.ui.Error( msg( 'dabfixer-error-select-first' ) ) );
				}
				const P = item.getData();
				this.close( {
					chosen: true,
					P: P,
					label: this.labelInput.getValue().replace( /[[\]|]/g, '' ).trim() || P,
					summary: this.summaryInput.getValue().trim()
				} );
			} );
		}
		return DabDialog.super.prototype.getActionProcess.call( this, action );
	};

	return DabDialog;
}

/* ------------------------------------------------------------------ *
 * Background save
 * ------------------------------------------------------------------ */

/**
 * Builds the wikitext link replacement for the chosen target.
 * @param {string} P Target page title
 * @param {string} label Display label
 * @return {string}
 */
function buildWikilink( P, label ) {
	return ( label === P ) ?
		'[[' + P + ']]' :
		'[[' + P + '|' + label + ']]';
}

/**
 * Builds the MediaWiki API edit parameters.
 * @param {Object} d Dialog context data
 * @param {Object} choice User selection { P, label, summary }
 * @param {string} newText New full wikitext with link replaced
 * @return {Object}
 */
function buildEditParams( d, choice, newText ) {
	const params = {
		action: 'edit',
		title: mw.config.get( 'wgPageName' ),
		text: newText,
		baserevid: d.revid,
		summary: choice.summary + msg( 'dabfixer-attribution' ),
		nocreate: 1,
		formatversion: 2
	};
	if ( d.section !== undefined ) {
		params.section = d.section;
	}
	return params;
}

/**
 * Backs up the current link state so it can be restored on rollback.
 * @param {HTMLAnchorElement} a
 * @return {{href: string|null, title: string|null, html: string, cls: string, dab: string|null}}
 */
function backupLinkState( a ) {
	return {
		href: a.getAttribute( 'href' ),
		title: a.getAttribute( 'title' ),
		html: a.innerHTML,
		cls: a.className,
		dab: a.dataset.dabTitle
	};
}

/**
 * Removes the intended-meaning template marker (e.g. [؟]) from the DOM if present,
 * returning backup info to restore it on rollback.
 * @param {Element|null} marker
 * @return {{el: Element|null, parent: Element|null, next: Node|null}|null}
 */
function backupMarker( marker ) {
	if ( !marker || !marker.parentNode ) {
		return null;
	}
	return {
		el: marker,
		parent: marker.parentNode,
		next: marker.nextSibling
	};
}

/**
 * Applies the optimistic UI update: changes link attributes, adds saving style,
 * removes the marker, and returns the marker backup for rollback.
 * @param {HTMLAnchorElement} a Clicked anchor element
 * @param {Object} choice User selection { P, label, summary }
 * @param {Object} d Dialog context data
 * @return {Object|null} Marker backup info, or null
 */
function applyOptimisticUpdate( a, choice, d ) {
	const mb = backupMarker( d.marker );
	if ( mb ) {
		mb.el.remove();
	}
	a.setAttribute( 'href', mw.util.getUrl( choice.P ) );
	a.title = choice.P;
	a.classList.remove( 'dabfixer-link', 'mw-redirect' );
	a.classList.add( 'dabfixer-saving' );
	delete a.dataset.dabTitle;
	if ( choice.label !== d.defaultLabel ) {
		a.textContent = choice.label;
	}
	return mb;
}

/**
 * Restores the link and marker to their pre-save state after a failed save.
 * @param {HTMLAnchorElement} a
 * @param {Object} backup Link state backup
 * @param {Object|null} mb Marker backup info
 */
function rollbackLinkState( a, backup, mb ) {
	a.setAttribute( 'href', backup.href );
	if ( backup.title === null ) {
		a.removeAttribute( 'title' );
	} else {
		a.setAttribute( 'title', backup.title );
	}
	a.innerHTML = backup.html;
	a.className = backup.cls;
	if ( backup.dab ) {
		a.dataset.dabTitle = backup.dab;
	}
	if ( mb ) {
		mb.parent.insertBefore( mb.el, mb.next );
	}
}

/**
 * Handles a successful save: removes saving style, updates revision, shows notification.
 * @param {HTMLAnchorElement} a
 * @param {Object} edit Edit response from the API
 */
function handleSaveSuccess( a, edit ) {
	a.classList.remove( 'dabfixer-saving' );
	if ( edit.newrevid ) {
		mw.config.set( { wgRevisionId: edit.newrevid, wgCurRevisionId: edit.newrevid } );
	}
	mw.notify( msg( 'dabfixer-save-success' ), { type: 'success' } );
}

/**
 * Handles a failed save: logs error, rolls back the optimistic UI update, shows error alert.
 * @param {HTMLAnchorElement} a
 * @param {Object} err Error object
 * @param {Object} backup Link state backup
 * @param {Object|null} mb Marker backup info
 */
function handleSaveError( a, err, backup, mb ) {
	logger.error( 'Failed to save disambiguation fix:', err );
	rollbackLinkState( a, backup, mb );
	OO.ui.alert( msg( 'dabfixer-save-failed', ( err && err.info ) || err ) );
}

/**
 * Saves page modification in the background and optimistically updates the clicked link.
 * @param {HTMLAnchorElement} a Clicked anchor element
 * @param {Object} d Dialog context data (text, revid, section, cand, marker, defaultLabel)
 * @param {Object} choice User selection { P, label, summary }
 */
export function startSave( a, d, choice ) {
	const c = d.cand;
	const newText = d.text.slice( 0, c.start ) + buildWikilink( choice.P, choice.label ) + d.text.slice( c.end );

	const backup = backupLinkState( a );
	const mb = applyOptimisticUpdate( a, choice, d );

	const params = buildEditParams( d, choice, newText );

	state.saving = true;
	const jq = api.postWithEditToken( params ).then( ( res ) => {
		if ( !res.edit || res.edit.result !== 'Success' ) {
			logger.error( 'Page edit rejected or blocked by abuse filter:', res );
			return $.Deferred().reject( {
				info: msg( 'dabfixer-save-abuse' )
			} );
		}
		return res.edit;
	}, ( code, result ) => {
		logger.error( 'API edit request failed:', code, result );
		return $.Deferred().reject( {
			info: ( result && result.error && result.error.info ) || code
		} );
	} );

	state.pendingSave = Promise.resolve( jq ).then(
		( edit ) => handleSaveSuccess( a, edit ),
		( err ) => handleSaveError( a, err, backup, mb )
	).then( () => {
		state.saving = false;
	} );
}
