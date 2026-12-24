/**
 * test/require-context.js — Polyfill require.context for Node.js test environment.
 */

/* eslint-disable security/detect-non-literal-fs-filename */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );

function resolveContextDir( dir ) {
	if ( path.isAbsolute( dir ) ) {
		return dir;
	}
	const fromSrc = path.resolve( rootDir, 'src', dir );
	if ( fs.existsSync( fromSrc ) ) {
		return fromSrc;
	}
	return path.resolve( rootDir, dir );
}

if ( typeof globalThis.require === 'undefined' || !globalThis.require.context ) {
	const prevRequire = globalThis.require;
	globalThis.require = function ( ...args ) {
		if ( typeof prevRequire === 'function' ) {
			return prevRequire( ...args );
		}
		throw new Error( 'require is not defined' );
	};
	if ( prevRequire ) {
		Object.assign( globalThis.require, prevRequire );
	}
	globalThis.require.context = function ( dir, deep = false, filter = /.*/ ) {
		const targetDir = resolveContextDir( dir );
		const readDir = ( currentDir ) => {
			let entries = [];
			for ( const item of fs.readdirSync( currentDir, { withFileTypes: true } ) ) {
				const fullPath = path.join( currentDir, item.name );
				if ( item.isDirectory() && deep ) {
					entries = entries.concat( readDir( fullPath ) );
				} else if ( item.isFile() ) {
					const relPath = './' + path.relative( targetDir, fullPath ).replace( /\\/g, '/' );
					if ( filter.test( relPath ) ) {
						entries.push( relPath );
					}
				}
			}
			return entries;
		};
		const req = function ( key ) {
			const filePath = path.join( targetDir, key.replace( /^\.\//, '' ) );
			return JSON.parse( fs.readFileSync( filePath, 'utf8' ) );
		};
		req.keys = () => readDir( targetDir );
		req.resolve = ( key ) => path.join( targetDir, key.replace( /^\.\//, '' ) );
		return req;
	};
}
