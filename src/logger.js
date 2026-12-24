/**
 * src/logger.js — Console logging utilities for DabFixer.
 */

const PREFIX = '[DabFixer]';

export const logger = {
	/**
	 * Logs an error to the console.
	 * @param {string} message
	 * @param {...any} args
	 */
	error( message, ...args ) {
		console.error( `${ PREFIX } ${ message }`, ...args );
	},

	/**
	 * Logs a warning or detected issue to the console.
	 * @param {string} message
	 * @param {...any} args
	 */
	warn( message, ...args ) {
		console.warn( `${ PREFIX } ${ message }`, ...args );
	},

	/**
	 * Logs informational diagnostic messages to the console.
	 * @param {string} message
	 * @param {...any} args
	 */
	info( message, ...args ) {
		console.info( `${ PREFIX } ${ message }`, ...args );
	},

	/**
	 * Logs debug messages to the console.
	 * @param {string} message
	 * @param {...any} args
	 */
	debug( message, ...args ) {
		console.debug( `${ PREFIX } ${ message }`, ...args );
	}
};
