/**
 * DabFixer v1.0.0
 *
 * src/index.js — Entry point.
 *
 * Checks page guard conditions, loads required MediaWiki ResourceLoader modules,
 * and initializes DabFixer.
 */

import { init } from './init.js';
import { logger } from './logger.js';

( function () {
	'use strict';

	if (
		mw.config.get( 'wgAction' ) !== 'view' ||
		!mw.config.get( 'wgIsArticle' ) ||
		!mw.config.get( 'wgArticleId' ) ||
		!mw.config.get( 'wgIsProbablyEditable' )
	) {
		return;
	}

	mw.loader.using( [
		'oojs-ui-core',
		'oojs-ui-widgets',
		'oojs-ui-windows',
		'mediawiki.api',
		'mediawiki.notification',
		'mediawiki.util',
		'mediawiki.Title',
		'mediawiki.storage'
	] ).then( init ).catch( ( e ) => {
		logger.error( 'Failed to load ResourceLoader modules:', e );
	} );

}() );
