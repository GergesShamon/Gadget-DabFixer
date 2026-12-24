/**
 * test/logger.test.js — Unit tests for logger console outputs.
 */

import './setup-mw.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { logger } from '../src/logger.js';

describe( 'logger module', () => {
	it( 'formats and passes error messages to console.error', () => {
		const original = console.error;
		const calls = [];
		console.error = ( ...args ) => {
			calls.push( args );
		};
		try {
			const err = new Error( 'Test failure' );
			logger.error( 'Something went wrong:', err, 123 );
			assert.equal( calls.length, 1 );
			assert.equal( calls[ 0 ][ 0 ], '[DabFixer] Something went wrong:' );
			assert.equal( calls[ 0 ][ 1 ], err );
			assert.equal( calls[ 0 ][ 2 ], 123 );
		} finally {
			console.error = original;
		}
	} );

	it( 'formats and passes warning messages to console.warn', () => {
		const original = console.warn;
		const calls = [];
		console.warn = ( ...args ) => {
			calls.push( args );
		};
		try {
			logger.warn( 'Warning detected:', 'stale page' );
			assert.equal( calls.length, 1 );
			assert.equal( calls[ 0 ][ 0 ], '[DabFixer] Warning detected:' );
			assert.equal( calls[ 0 ][ 1 ], 'stale page' );
		} finally {
			console.warn = original;
		}
	} );

	it( 'formats and passes info messages to console.info', () => {
		const original = console.info;
		const calls = [];
		console.info = ( ...args ) => {
			calls.push( args );
		};
		try {
			logger.info( 'Information message' );
			assert.equal( calls.length, 1 );
			assert.equal( calls[ 0 ][ 0 ], '[DabFixer] Information message' );
		} finally {
			console.info = original;
		}
	} );

	it( 'formats and passes debug messages to console.debug', () => {
		const original = console.debug;
		const calls = [];
		console.debug = ( ...args ) => {
			calls.push( args );
		};
		try {
			logger.debug( 'Debugging trace', { a: 1 } );
			assert.equal( calls.length, 1 );
			assert.equal( calls[ 0 ][ 0 ], '[DabFixer] Debugging trace' );
			assert.deepEqual( calls[ 0 ][ 1 ], { a: 1 } );
		} finally {
			console.debug = original;
		}
	} );
} );
