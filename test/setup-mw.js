/**
 * test/setup-mw.js — Mock mw environment for Node.js unit tests.
 */

import './require-context.js';

class MwMap {
	constructor( values ) {
		this.values = {};
		if ( values ) {
			this.set( values );
		}
	}

	get( selection, fallback ) {
		if ( typeof selection === 'string' ) {
			return Object.prototype.hasOwnProperty.call( this.values, selection ) ?
				this.values[ selection ] :
				fallback;
		}
		if ( Array.isArray( selection ) ) {
			const res = {};
			for ( const k of selection ) {
				res[ k ] = this.get( k, fallback );
			}
			return res;
		}
		return Object.assign( {}, this.values );
	}

	set( selection, value ) {
		if ( typeof selection === 'object' && selection !== null ) {
			Object.assign( this.values, selection );
		} else {
			this.values[ selection ] = value;
		}
	}

	exists( selection ) {
		if ( typeof selection === 'string' ) {
			return Object.prototype.hasOwnProperty.call( this.values, selection ) &&
				this.values[ selection ] !== null &&
				this.values[ selection ] !== undefined;
		}
		if ( Array.isArray( selection ) ) {
			return selection.every( ( k ) => this.exists( k ) );
		}
		return false;
	}
}

const mwMessages = new MwMap();

globalThis.mw = {
	Map: MwMap,
	messages: mwMessages,
	message( key, ...params ) {
		const exists = mwMessages.exists( key );
		let text = exists ? mwMessages.get( key ) : '⧼' + key + '⧽';
		params.forEach( ( p, idx ) => {
			text = text.replace( new RegExp( '\\$' + ( idx + 1 ), 'g' ), () => p );
		} );
		return {
			text() {
				return text;
			},
			exists() {
				return exists;
			}
		};
	},
	msg( key, ...params ) {
		return globalThis.mw.message( key, ...params ).text();
	},
	Title: {
		newFromText( text ) {
			if ( !text || typeof text !== 'string' ) {
				return null;
			}
			const cleaned = text.trim().replace( /_/g, ' ' );
			if ( !cleaned ) {
				return null;
			}
			return {
				getPrefixedText() {
					return cleaned.charAt( 0 ).toUpperCase() + cleaned.slice( 1 );
				},
				getNamespaceId() {
					return 0;
				}
			};
		}
	},
	config: {
		get( key ) {
			if ( key === 'wgPageName' ) {
				return 'Test_Page';
			}
			if ( key === 'wgTitle' ) {
				return 'Test Page';
			}
			return null;
		}
	}
};
