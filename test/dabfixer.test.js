/**
 * test/dabfixer.test.js — Unit tests and benchmark suite for DabFixer pure functions.
 * Run with: node --test test/dabfixer.test.js
 */

import './setup-mw.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

import { msg, setLang } from '../src/i18n.js';
import { normTitle } from '../src/titles.js';
import {
	maskWikitext, cleanWt, renderWt, renderWtContext, buildParseSnippet,
	parseTplParams, findCandidates, pickCandidate
} from '../src/wikitext.js';
import {
	normAr, normEn, shorten, tokens, suggestBest,
	clearLeadCache, leadSample, sectionHeading
} from '../src/suggest.js';
import { setWikiLang, getTplRe, getMarkerRe, getEntryTplRe, stripMarker, VERSION } from '../src/config.js';
import { htmlContextAround } from '../src/dom.js';

describe( 'i18n message store', () => {
	it( 'returns Arabic messages by default', () => {
		setLang( 'ar' );
		assert.equal( msg( 'dabfixer-portlet-label' ), 'تفعيل/تعطيل مصلح وصلات التوضيح' );
	} );

	it( 'substitutes parameters correctly', () => {
		setLang( 'ar' );
		const text = msg( 'dabfixer-edit-summary', 'صفحة توضيح', 'الصفحة المستهدفة' );
		assert.equal( text, 'استبدال وصلة التوضيح [[صفحة توضيح]] بـ[[الصفحة المستهدفة]]' );
	} );

	it( 'switches language to English', () => {
		setLang( 'en' );
		assert.equal( msg( 'dabfixer-portlet-label' ), 'Toggle DabFixer' );
		assert.equal(
			msg( 'dabfixer-edit-summary', 'Foo', 'Bar' ),
			'Replace disambiguation link [[Foo]] with [[Bar]]'
		);
	} );

	it( 'registers messages into mw.messages', () => {
		setLang( 'ar' );
		assert.equal( mw.messages.exists( 'dabfixer-portlet-label' ), true );
		assert.equal( mw.messages.get( 'dabfixer-portlet-label' ), 'تفعيل/تعطيل مصلح وصلات التوضيح' );
	} );

	it( 'allows mw.msg to format messages loaded into mw.messages', () => {
		setLang( 'en' );
		assert.equal(
			mw.msg( 'dabfixer-edit-summary', 'Foo', 'Bar' ),
			'Replace disambiguation link [[Foo]] with [[Bar]]'
		);
	} );

	it( 'falls back to key when key does not exist', () => {
		assert.equal( msg( 'non-existent-key' ), 'non-existent-key' );
	} );

	it( 'handles replacement safely when parameter contains special dollar tokens', () => {
		setLang( 'en' );
		const text = msg( 'dabfixer-edit-summary', 'Foo', 'Bar $& $1' );
		assert.equal( text, 'Replace disambiguation link [[Foo]] with [[Bar $& $1]]' );
	} );

	it( 'supports any new language file added to i18n without modifying code', () => {
		const rootDir = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
		const frPath = path.join( rootDir, 'i18n', 'fr.json' );
		try {
			fs.writeFileSync( frPath, JSON.stringify( {
				'@metadata': { authors: [ 'Test' ] },
				'dabfixer-portlet-label': 'Basculer DabFixer',
				'dabfixer-edit-summary': 'Remplacer le lien [[$1]] par [[$2]]'
			} ) );
			setLang( 'fr' );
			assert.equal( msg( 'dabfixer-portlet-label' ), 'Basculer DabFixer' );
			assert.equal(
				msg( 'dabfixer-edit-summary', 'Foo', 'Bar' ),
				'Remplacer le lien [[Foo]] par [[Bar]]'
			);
			assert.equal( mw.messages.get( 'dabfixer-portlet-label' ), 'Basculer DabFixer' );
		} finally {
			if ( fs.existsSync( frPath ) ) {
				fs.unlinkSync( frPath );
			}
			setLang( 'ar' );
		}
	} );

	it( 'does not treat qqq documentation as a language', () => {
		setLang( 'qqq' );
		// Should fall back to English since qqq is not a message language
		assert.equal( msg( 'dabfixer-portlet-label' ), 'Toggle DabFixer' );
	} );

	it( 'loads template and marker configurations from i18n messages in Arabic', () => {
		setWikiLang( 'ar' );
		assert.ok( getTplRe().test( '{{المقصود|Page|Label}}' ) );
		assert.ok( getMarkerRe().test( '[؟]' ) );
		assert.ok( getEntryTplRe().test( '{{وصف صفحة توضيح|Page|Desc}}' ) );
		assert.ok( getEntryTplRe().test( '{{وصت|Page|Desc}}' ) );
		assert.equal( stripMarker( '[؟] بعد' ), 'بعد' );
	} );

	it( 'disables templates and markers when configured with "-" in English', () => {
		setWikiLang( 'en' );
		assert.equal( getTplRe(), null );
		assert.equal( getMarkerRe(), null );
		assert.equal( getEntryTplRe(), null );
		assert.equal( stripMarker( '[?] after' ), '[?] after' );
	} );
} );

describe( 'configuration and versioning', () => {
	it( 'exports project version matching package.json', () => {
		const rootDir = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
		const pkg = JSON.parse( fs.readFileSync( path.join( rootDir, 'package.json' ), 'utf8' ) );
		assert.equal( VERSION, pkg.version );
		assert.match( VERSION, /^\d+\.\d+\.\d+$/ );
	} );
} );

describe( 'titles normalization', () => {
	it( 'normalizes spaces and underscores', () => {
		assert.equal( normTitle( 'cairo_university' ), 'Cairo university' );
		assert.equal( normTitle( '  alexandria  ' ), 'Alexandria' );
	} );

	it( 'returns null on empty string', () => {
		assert.equal( normTitle( '' ), null );
	} );

	it( 'returns null on null or undefined input', () => {
		assert.equal( normTitle( null ), null );
		assert.equal( normTitle( undefined ), null );
	} );
} );

describe( 'wikitext parsing', () => {
	it( 'masks comments and nowiki tags while preserving string length', () => {
		const text = 'Hello <!-- comment --> and <nowiki>[[Link]]</nowiki> world';
		const masked = maskWikitext( text );
		assert.equal( masked.length, text.length );
		assert.ok( !masked.includes( 'comment' ) );
		assert.ok( !masked.includes( '[[Link]]' ) );
		assert.ok( masked.startsWith( 'Hello ' ) );
		assert.ok( masked.endsWith( ' world' ) );
	} );

	it( 'masks self-closing nowiki and math tags without swallowing subsequent links', () => {
		const text = 'Before <nowiki /> [[ValidLink]] and <math id="m1" /> [[AnotherLink]] after';
		const masked = maskWikitext( text );
		assert.equal( masked.length, text.length );
		assert.ok( masked.includes( '[[ValidLink]]' ) );
		assert.ok( masked.includes( '[[AnotherLink]]' ) );
		assert.ok( !masked.includes( '<nowiki />' ) );
		assert.ok( !masked.includes( '<math id="m1" />' ) );
	} );

	it( 'strips wikitext syntax in cleanWt', () => {
		const wt = 'النص [[القاهرة|مدينة القاهرة]] مع <ref>مصدر</ref> و {{قالب}} مائل \'\'\'عريض\'\'\'';
		const cleaned = cleanWt( wt );
		assert.ok( cleaned.includes( 'مدينةالقاهرة' ) );
		assert.ok( !cleaned.includes( '<ref>' ) );
		assert.ok( !cleaned.includes( 'مصدر' ) );
		assert.ok( !cleaned.includes( '{{' ) );
		assert.ok( !cleaned.includes( "'''" ) );
	} );

	it( 'parses template parameters', () => {
		const [ p1, p2 ] = parseTplParams( '|القاهرة (توضيح)|القاهرة' );
		assert.equal( p1, 'القاهرة (توضيح)' );
		assert.equal( p2, 'القاهرة' );

		const [ n1, n2 ] = parseTplParams( '|2=ثاني|1=أول' );
		assert.equal( n1, 'أول' );
		assert.equal( n2, 'ثاني' );
	} );

	it( 'finds wikitext candidate links and templates', () => {
		setWikiLang( 'ar' );
		const wikitext = 'في [[مصر]] زار [[القاهرة]] وأيضاً {{المقصود|القاهرة|العاصمة}} هنا.';
		const cands = findCandidates( wikitext, 'القاهرة' );
		assert.equal( cands.length, 2 );

		// First candidate is normal link [[القاهرة]]
		assert.equal( cands[ 0 ].target, 'القاهرة' );
		assert.equal( cands[ 0 ].full, '[[القاهرة]]' );

		// Second candidate is template {{المقصود|...}}
		assert.equal( cands[ 1 ].kind, 'template' );
		assert.equal( cands[ 1 ].p1, 'القاهرة' );
	} );

	it( 'picks the best candidate matching surrounding context', () => {
		const text = 'ولد في [[القاهرة]] عام 1950. ثم انتقل إلى [[القاهرة]] مرة أخرى لاحقاً.';
		const cands = findCandidates( text, 'القاهرة' );
		assert.equal( cands.length, 2 );

		const ctx = { before: 'ولدفي', after: 'عام1950' };
		const result = pickCandidate( text, cands, ctx, 0 );
		assert.equal( result.cand.start, cands[ 0 ].start );
		assert.equal( result.ambiguous, false );
	} );
} );

describe( 'suggest scoring and text normalization', () => {
	before( () => {
		setWikiLang( 'ar' );
	} );

	it( 'normalizes Arabic text', () => {
		assert.equal( normAr( 'القَاهِرَةُ' ), 'القاهره' );
		assert.equal( normAr( 'إبراهيم' ), 'ابراهيم' );
		assert.equal( normAr( 'عليّ' ), 'علي' );
		assert.equal( normAr( '١٩٩٤' ), '1994' );
	} );

	it( 'normalizes English text', () => {
		assert.equal( normEn( "Cairo's Capital" ), 'cairos capital' );
	} );

	it( 'shortens text at word boundary', () => {
		assert.equal( shorten( 'This is a long sentence for testing', 15 ), 'This is a long…' );
		assert.equal( shorten( 'Short', 10 ), 'Short' );
	} );

	it( 'tokenizes Arabic text removing stopwords and prefixes', () => {
		const toks = tokens( 'ولد في مدينة القاهرة الكبرى' );
		assert.ok( toks.includes( 'مدين' ) || toks.includes( 'مدينه' ) );
		assert.ok( !toks.includes( 'في' ) ); // Stopword removed
	} );

	it( 'tokenizes English text when WIKI_LANG is en', () => {
		setWikiLang( 'en' );
		const toks = tokens( 'Born in the capital city of France' );
		assert.ok( !toks.includes( 'the' ) );
		assert.ok( !toks.includes( 'in' ) );
		assert.ok( !toks.includes( 'of' ) );
		assert.ok( toks.includes( 'capit' ) || toks.includes( 'capital' ) );
	} );

	it( 'suggestBest scores and selects the most relevant candidate', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Paris (France)',
				description: 'Capital of France',
				extract: 'Paris is the capital and most populous city of France.',
				views: 5000
			},
			{
				title: 'Paris, Texas',
				description: 'City in Texas, United States',
				extract: 'Paris is a city in Lamar County, Texas, United States.',
				views: 100
			}
		];
		const prof = {
			'Paris (France)': { extract: entries[ 0 ].extract, linksHere: true },
			'Paris, Texas': { extract: entries[ 1 ].extract, linksHere: false }
		};
		const ctx = {
			local: 'He travelled to Europe and visited France to see the Eiffel Tower in Paris.',
			lead: 'Europe article lead about France and European cities.',
			title: 'History of Europe',
			exclude: new Set( [ 'paris' ] ),
			linked: new Set( [ 'Paris (France)', 'France' ] ),
			neighbors: [ 'France' ]
		};
		const hood = {
			'Paris (France)': 3,
			'Paris, Texas': 0
		};

		const suggestion = suggestBest( entries, prof, ctx, hood );
		assert.ok( suggestion !== null );
		assert.equal( suggestion.best.title, 'Paris (France)' );
		assert.equal( suggestion.confident, true );
	} );
} );

describe( 'evaluation benchmark suite', () => {
	it( 'disambiguates films by year in English (Titanic 1997 vs 1953)', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Titanic (1997 film)',
				description: '1997 disaster film directed by James Cameron',
				extract: 'Titanic is a 1997 epic romance disaster film directed by James Cameron.',
				views: 100000
			},
			{
				title: 'Titanic (1953 film)',
				description: '1953 drama film directed by Jean Negulesco',
				extract: 'Titanic is a 1953 American drama film directed by Jean Negulesco.',
				views: 5000
			}
		];
		const prof = {
			'Titanic (1997 film)': { extract: entries[ 0 ].extract },
			'Titanic (1953 film)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'In 1997 James Cameron directed the blockbuster disaster film starring Leonardo DiCaprio.',
			lead: 'James Cameron is a Canadian filmmaker.',
			title: 'James Cameron',
			exclude: new Set( [ 'titanic' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'Titanic (1997 film)' );
		assert.equal( res.confident, true );
	} );

	it( 'disambiguates championships by year in Arabic (كأس العالم 1994 vs 1998)', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'كأس العالم 1994',
				description: 'بطولة كأس العالم لكرة القدم أقيمت في الولايات المتحدة',
				extract: 'كأس العالم 1994 هي البطولة الخامسة عشرة من بطولات كأس العالم أقيمت في الولايات المتحدة.',
				views: 15000
			},
			{
				title: 'كأس العالم 1998',
				description: 'بطولة كأس العالم لكرة القدم أقيمت في فرنسا',
				extract: 'كأس العالم 1998 هي البطولة السادسة عشرة من بطولات كأس العالم أقيمت في فرنسا.',
				views: 18000
			}
		];
		const prof = {
			'كأس العالم 1994': { extract: entries[ 0 ].extract },
			'كأس العالم 1998': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'فاز منتخب البرازيل باللقب بعد تغلبه على إيطاليا في نهائي 1994 بالولايات المتحدة.',
			lead: 'منتخب البرازيل لكرة القدم.',
			title: 'منتخب البرازيل',
			exclude: new Set( [ 'كاس', 'العالم' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'كأس العالم 1994' );
		assert.equal( res.confident, true );
	} );

	it( 'disambiguates years formatted with Eastern Arabic numerals (١٩٩٨)', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'كأس العالم 1998',
				description: 'بطولة كأس العالم لكرة القدم أقيمت في فرنسا',
				extract: 'كأس العالم 1998 هي البطولة السادسة عشرة أقيمت في فرنسا وفازت بها فرنسا.',
				views: 20000
			},
			{
				title: 'كأس العالم 2002',
				description: 'بطولة كأس العالم لكرة القدم في كوريا الجنوبية واليابان',
				extract: 'كأس العالم 2002 أقيمت في كوريا الجنوبية واليابان.',
				views: 15000
			}
		];
		const prof = {
			'كأس العالم 1998': { extract: entries[ 0 ].extract },
			'كأس العالم 2002': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'أقيمت البطولة في فرنسا عام ١٩٩٨ وحقق المنتخب الفرنسي لقبه الأول.',
			lead: '',
			title: 'فرنسا',
			exclude: new Set( [ 'كاس', 'العالم' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'كأس العالم 1998' );
		assert.equal( res.confident, true );
	} );

	it( 'disambiguates professions using section heading context in English', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'John Smith (politician)',
				description: 'British politician and Labour Party leader',
				extract: 'John Smith was a British politician who served as Leader of the Labour Party.',
				views: 20000
			},
			{
				title: 'John Smith (footballer)',
				description: 'English professional footballer',
				extract: 'John Smith was an English professional footballer who played as a forward.',
				views: 5000
			}
		];
		const prof = {
			'John Smith (politician)': { extract: entries[ 0 ].extract },
			'John Smith (footballer)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			section: 'Political career and parliament',
			local: 'He ran for office and was elected as a member of parliament.',
			lead: '',
			title: 'British Elections',
			exclude: new Set( [ 'john', 'smith' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'John Smith (politician)' );
		assert.equal( res.confident, true );
	} );

	it( 'disambiguates professions using section heading context in Arabic', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'محمد علي (ملاكم)',
				description: 'ملاكم أمريكي وبطل العالم للوزن الثقيل',
				extract: 'محمد علي ملاكم أمريكي يعد من أشهر الرياضيين في الملاكمة.',
				views: 50000
			},
			{
				title: 'محمد علي (لاعب كرة قدم)',
				description: 'لاعب كرة قدم ومهاجم',
				extract: 'محمد علي لاعب كرة قدم لعب كحارس مرمى ومهاجم في الدوري.',
				views: 2000
			}
		];
		const prof = {
			'محمد علي (ملاكم)': { extract: entries[ 0 ].extract },
			'محمد علي (لاعب كرة قدم)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			section: 'المسيرة الكروية',
			local: 'شارك كحارس مرمى في صفوف الفريق وفاز بكأس البطولة.',
			lead: '',
			title: 'تاريخ الرياضة',
			exclude: new Set( [ 'محمد', 'علي' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'محمد علي (لاعب كرة قدم)' );
		assert.equal( res.confident, true );
	} );

	it( 'favors immediate window tokens over distant paragraph tokens', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Mercury (element)',
				description: 'Chemical element with symbol Hg',
				extract: 'Mercury is a heavy silvery d-block element and liquid metal used in thermometers.',
				views: 12000
			},
			{
				title: 'Mercury (planet)',
				description: 'Smallest planet in the Solar System',
				extract: 'Mercury is the smallest planet in the Solar System and the closest to the Sun.',
				views: 15000
			}
		];
		const prof = {
			'Mercury (element)': { extract: entries[ 0 ].extract },
			'Mercury (planet)': { extract: entries[ 1 ].extract }
		};
		// Immediate window (weight 4) mentions chemical element thermometer.
		// Extended window (weight 2) mentions telescope orbit solar astronomy.
		const ctx = {
			immediate: 'filled the thermometer with liquid metal mercury',
			local: 'astronomy telescope orbit solar system filled the thermometer with liquid metal mercury',
			lead: 'Scientific instruments in history.',
			title: 'Thermometers',
			exclude: new Set( [ 'mercury' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'Mercury (element)' );
		assert.equal( res.confident, true );
	} );

	it( 'uses table row context fallback for short table cells in English', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Paris (France)',
				description: 'Capital city of France',
				extract: 'Paris is the capital and most populous city of France.',
				views: 80000
			},
			{
				title: 'Paris, Texas',
				description: 'City in Texas, United States',
				extract: 'Paris is a city in Lamar County, Texas.',
				views: 500
			}
		];
		const prof = {
			'Paris (France)': { extract: entries[ 0 ].extract },
			'Paris, Texas': { extract: entries[ 1 ].extract }
		};
		// Inside td, local was augmented with row text
		const ctx = {
			immediate: 'Paris',
			local: '1924 Summer Olympics Host city Paris France gold medal athletics',
			lead: '',
			title: 'Olympic Games host cities',
			exclude: new Set( [ 'paris' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'Paris (France)' );
		assert.equal( res.poor, false );
		assert.equal( res.confident, true );
	} );

	it( 'uses table row context fallback for short table cells in Arabic', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'النادي الأهلي (مصر)',
				description: 'نادي رياضي مصري مقره القاهرة',
				extract: 'النادي الأهلي للرياضة البدنية نادي رياضي مصري محترف مقره في القاهرة.',
				views: 70000
			},
			{
				title: 'النادي الأهلي (السعودية)',
				description: 'نادي كرة قدم سعودي مقره جدة',
				extract: 'النادي الأهلي السعودي هو ناد رياضي سعودي مقره في مدينة جدة.',
				views: 35000
			}
		];
		const prof = {
			'النادي الأهلي (مصر)': { extract: entries[ 0 ].extract },
			'النادي الأهلي (السعودية)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			immediate: 'الأهلي',
			local: 'دوري أبطال إفريقيا 2006 البطل القاهرة مصر استاد القاهرة',
			lead: '',
			title: 'سجل بطولات إفريقيا',
			exclude: new Set( [ 'الاهلي' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'النادي الأهلي (مصر)' );
		assert.equal( res.poor, false );
		assert.equal( res.confident, true );
	} );

	it( 'uses list item context fallback for short list items in English', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Speed (1994 film)',
				description: '1994 action film starring Keanu Reeves',
				extract: 'Speed is a 1994 American action thriller film directed by Jan de Bont.',
				views: 12000
			},
			{
				title: 'Speed (physics)',
				description: 'Rate of change of position of an object',
				extract: 'In physics, speed is the magnitude of velocity of an object.',
				views: 20000
			}
		];
		const prof = {
			'Speed (1994 film)': { extract: entries[ 0 ].extract },
			'Speed (physics)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			immediate: 'Speed',
			local: 'Selected action films 1994 starring Keanu Reeves box office hit Speed',
			lead: '',
			title: 'Keanu Reeves filmography',
			exclude: new Set( [ 'speed' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'Speed (1994 film)' );
		assert.equal( res.confident, true );
	} );

	it( 'uses list item context fallback for short list items in Arabic', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'الهروب (فيلم)',
				description: 'فيلم مصري أُنتج عام 1991 بطولة أحمد زكي',
				extract: 'الهروب فيلم دراما وإثارة مصري أُنتج عام 1991 من إخراج عاطف الطيب وبطولة أحمد زكي.',
				views: 8000
			},
			{
				title: 'الهروب (مسلسل)',
				description: 'مسلسل تلفزيوني مصري عرض عام 2012',
				extract: 'الهروب مسلسل تلفزيوني مصري عرض في موسم رمضان عام 2012.',
				views: 3000
			}
		];
		const prof = {
			'الهروب (فيلم)': { extract: entries[ 0 ].extract },
			'الهروب (مسلسل)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			immediate: 'الهروب',
			local: 'الأفلام السينمائية بطولة أحمد زكي إخراج عاطف الطيب عام 1991 فيلم الهروب',
			lead: '',
			title: 'أحمد زكي',
			exclude: new Set( [ 'الهروب' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'الهروب (فيلم)' );
		assert.equal( res.confident, true );
	} );

	it( 'avoids high-views popularity trap in English (London, Ontario vs London)', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'London',
				description: 'Capital of the United Kingdom',
				extract: 'London is the capital of England and the United Kingdom.',
				views: 10000000
			},
			{
				title: 'London, Ontario',
				description: 'City in Ontario, Canada',
				extract: 'London is a city in southwestern Ontario, Canada, in Middlesex County along the Thames.',
				views: 5000
			}
		];
		const prof = {
			London: { extract: entries[ 0 ].extract },
			'London, Ontario': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'He attended university in Ontario, Canada, settling in Middlesex.',
			lead: '',
			title: 'Education in Ontario',
			exclude: new Set( [ 'london' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'London, Ontario' );
		assert.equal( res.confident, true );
	} );

	it( 'avoids high-views popularity trap in Arabic (الإسكندرية العراق vs الإسكندرية)', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'الإسكندرية',
				description: 'مدينة مصرية على ساحل البحر الأبيض المتوسط',
				extract: 'الإسكندرية هي العاصمة الثانية لمصر وكانت عاصمتها قديما.',
				views: 800000
			},
			{
				title: 'الإسكندرية (العراق)',
				description: 'مدينة عراقية في محافظة بابل',
				extract: 'الإسكندرية مدينة عراقية وناحية تقع شمال محافظة بابل على نهر الفرات.',
				views: 1200
			}
		];
		const prof = {
			الإسكندرية: { extract: entries[ 0 ].extract },
			'الإسكندرية (العراق)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'تقع شمال محافظة بابل في العراق بالقرب من نهر الفرات.',
			lead: '',
			title: 'محافظة بابل',
			exclude: new Set( [ 'الاسكندريه' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'الإسكندرية (العراق)' );
		assert.equal( res.confident, true );
	} );

	it( 'refuses confident selection when candidates are closely matched in English', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Lincoln City F.C.',
				description: 'English football club based in Lincoln',
				extract: 'Lincoln City Football Club is a professional football club based in Lincoln.',
				views: 3000
			},
			{
				title: 'Lincoln United F.C.',
				description: 'English football club based in Lincoln',
				extract: 'Lincoln United Football Club is a football club based in Lincoln.',
				views: 2800
			}
		];
		const prof = {
			'Lincoln City F.C.': { extract: entries[ 0 ].extract },
			'Lincoln United F.C.': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'He signed with the football club in Lincoln.',
			lead: '',
			title: 'Player biography',
			exclude: new Set( [ 'lincoln' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.confident, false );
	} );

	it( 'refuses confident selection when candidates are closely matched in Arabic', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'الترجي الرياضي التونسي',
				description: 'نادي كرة قدم تونسي',
				extract: 'الترجي الرياضي التونسي هو ناد رياضي تونسي متعدد الاختصاصات مقره تونس العاصمة.',
				views: 25000
			},
			{
				title: 'الترجي الرياضي الجرجيسي',
				description: 'نادي كرة قدم تونسي',
				extract: 'الترجي الرياضي الجرجيسي هو ناد رياضي تونسي متعدد الاختصاصات مقره جرجيس.',
				views: 22000
			}
		];
		const prof = {
			'الترجي الرياضي التونسي': { extract: entries[ 0 ].extract },
			'الترجي الرياضي الجرجيسي': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'لعب النادي مباراة ضد الترجي.',
			lead: '',
			title: 'مباراة ودية',
			exclude: new Set( [ 'الترجي' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.confident, false );
	} );

	it( 'refuses confident selection on weak/uninformative context in English', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Michael Jordan',
				description: 'American basketball player',
				extract: 'Michael Jeffrey Jordan is an American businessman and former professional basketball player.',
				views: 50000
			},
			{
				title: 'Jordan',
				description: 'Country in Western Asia',
				extract: 'Jordan, officially the Hashemite Kingdom of Jordan, is a country in Western Asia.',
				views: 30000
			}
		];
		const prof = {
			'Michael Jordan': { extract: entries[ 0 ].extract },
			Jordan: { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'See also Jordan for further reference.',
			lead: '',
			title: 'Overview',
			exclude: new Set( [ 'jordan' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.confident, false );
	} );

	it( 'refuses confident selection on weak/uninformative context in Arabic', () => {
		setWikiLang( 'ar' );
		const entries = [
			{
				title: 'الجزيرة (قناة)',
				description: 'قناة إخبارية فضائية',
				extract: 'الجزيرة قناة تلفزيونية إخبارية حكومية قطرية مقرها الدوحة.',
				views: 30000
			},
			{
				title: 'شبه الجزيرة العربية',
				description: 'منطقة جغرافية في جنوب غرب آسيا',
				extract: 'شبه الجزيرة العربية منطقة جغرافية تقع في جنوب غرب قارة آسيا.',
				views: 25000
			}
		];
		const prof = {
			'الجزيرة (قناة)': { extract: entries[ 0 ].extract },
			'شبه الجزيرة العربية': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'انظر هنا أيضا الجزيرة.',
			lead: '',
			title: 'مقدمة عامة',
			exclude: new Set( [ 'الجزيره' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.confident, false );
	} );

	it( 'weights Wikidata short descriptions higher than full extract mentions', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'The Trap (1995 film)',
				description: '1995 documentary film',
				extract: 'A project exploring media narratives over modern history.',
				views: 500
			},
			{
				title: 'The Trap (book)',
				description: 'Philosophical novel',
				extract: 'A fictional story about a character watching a documentary on television in 1995.',
				views: 600
			}
		];
		const prof = {
			'The Trap (1995 film)': { extract: entries[ 0 ].extract },
			'The Trap (book)': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'He directed the 1995 documentary film screened at the festival.',
			lead: '',
			title: 'Film festival',
			exclude: new Set( [ 'trap' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.equal( res.best.title, 'The Trap (1995 film)' );
		assert.equal( res.confident, true );
	} );

	it( 'preserves natural surface forms in d.words for UI display', () => {
		setWikiLang( 'en' );
		const entries = [
			{
				title: 'Paris (France)',
				description: 'Capital of France',
				extract: 'Paris is the capital of France.',
				views: 5000
			},
			{
				title: 'Paris, Texas',
				description: 'City in Texas',
				extract: 'Paris is a city in Lamar County, Texas.',
				views: 100
			}
		];
		const prof = {
			'Paris (France)': { extract: entries[ 0 ].extract },
			'Paris, Texas': { extract: entries[ 1 ].extract }
		};
		const ctx = {
			local: 'He visited France and explored the capital.',
			lead: '',
			title: 'Travels',
			exclude: new Set( [ 'paris' ] ),
			linked: new Set(),
			neighbors: []
		};
		const res = suggestBest( entries, prof, ctx, {} );
		assert.ok( res !== null );
		assert.ok( res.best.words.includes( 'capital' ) || res.best.words.includes( 'France' ) );
		// Ensure words are unstemmed surface words, not truncated like 'capit' or 'franc'
		assert.ok( !res.best.words.includes( 'capit' ) );
	} );

	it( 'stems Arabic compound proclitics, single proclitics, and plural suffixes', () => {
		setWikiLang( 'ar' );
		const toks = tokens( 'وبالمصريين والسيارات الحديثة يعد أهم وأشهر' );
		assert.ok( toks.includes( 'مصر' ) );
		assert.ok( toks.includes( 'سيار' ) );
		// Filler stopwords removed
		assert.ok( !toks.includes( 'يعد' ) );
		assert.ok( !toks.includes( 'اهم' ) );
		assert.ok( !toks.includes( 'اشهر' ) );
	} );

	it( 'stems English plurals, past tense, and preserves short roots', () => {
		setWikiLang( 'en' );
		const toks = tokens( 'He studied in cities with kings and players' );
		assert.ok( toks.includes( 'study' ) );
		assert.ok( toks.includes( 'city' ) );
		assert.ok( toks.includes( 'king' ) ); // Short root preserved (not stemmed to k)
		assert.ok( toks.includes( 'play' ) );
	} );

	it( 'memoizes leadSample results across calls for the same revision', () => {
		clearLeadCache();
		// Initial call without document returns empty string
		assert.equal( leadSample(), '' );

		// Mock minimal DOM paragraph
		const mockP = {
			cloneNode() {
				return {
					querySelectorAll() {
						return [];
					},
					textContent: 'This is a long introductory lead paragraph for testing leadSample memoization.'
				};
			}
		};
		globalThis.document = {
			querySelectorAll( sel ) {
				if ( sel === '#mw-content-text .mw-parser-output > p' ) {
					return [ mockP ];
				}
				return [];
			}
		};

		clearLeadCache();
		const l1 = leadSample();
		assert.ok( l1.startsWith( 'This is a long introductory' ) );
		const l2 = leadSample();
		assert.equal( l1, l2 ); // Memoized hit
		delete globalThis.document;
	} );

	it( 'locates section heading preceding an anchor element', () => {
		const h2 = {
			compareDocumentPosition() {
				return 4; // Node.DOCUMENT_POSITION_FOLLOWING
			},
			cloneNode() {
				return {
					querySelectorAll() {
						return [];
					},
					textContent: 'Filmography'
				};
			}
		};
		const mockContent = {
			contains() {
				return true;
			},
			querySelectorAll() {
				return [ h2 ];
			}
		};
		globalThis.document = {
			getElementById( id ) {
				if ( id === 'mw-content-text' ) {
					return mockContent;
				}
				return null;
			}
		};

		const heading = sectionHeading( {} );
		assert.equal( heading, 'Filmography' );
		delete globalThis.document;
	} );
} );

describe( 'renderWt and renderWtContext', () => {
	it( 'renders wikitext into readable spaced text', () => {
		const wt = "'''النص''' [[القاهرة|مدينة القاهرة]] مع <ref>مصدر</ref> و{{قالب|foo}} <!-- تعليق --> هنا.";
		assert.equal( renderWt( wt ), 'النص مدينة القاهرة مع و هنا.' );
	} );

	it( 'renders candidate excerpt with label and strips refs/templates', () => {
		const text = 'He travelled from [[London]]<ref>Citation here</ref> to [[Paris|the city of Paris]] in 1924.';
		const cands = findCandidates( text, 'Paris' );
		const ctx = renderWtContext( text, cands[ 0 ], 100 );
		assert.equal( ctx.before, 'He travelled from London to ' );
		assert.equal( ctx.label, 'the city of Paris' );
		assert.equal( ctx.after, ' in 1924.' );
	} );

	it( 'truncates long wikitext context on word boundaries with ellipses', () => {
		const beforeText = 'alpha beta gamma delta epsilon zeta eta theta iota ';
		const afterText = ' kappa lambda mu nu xi omicron pi rho sigma tau';
		const text = beforeText + '[[Cairo]]' + afterText;
		const cands = findCandidates( text, 'Cairo' );
		const ctx = renderWtContext( text, cands[ 0 ], 25 );
		assert.ok( ctx.before.startsWith( '…' ) );
		assert.ok( ctx.before.endsWith( 'iota ' ) );
		assert.equal( ctx.label, 'Cairo' );
		assert.ok( ctx.after.startsWith( ' kappa' ) );
		assert.ok( ctx.after.endsWith( '…' ) );
	} );

	it( 'handles template candidates using fallbackLabel', () => {
		setWikiLang( 'ar' );
		const text = 'في {{المقصود|القاهرة|العاصمة}} بمصر.';
		const cands = findCandidates( text, 'القاهرة' );
		const ctx = renderWtContext( text, cands[ 0 ], 100, 'العاصمة' );
		assert.equal( ctx.before, 'في ' );
		assert.equal( ctx.label, 'العاصمة' );
		assert.equal( ctx.after, ' بمصر.' );
	} );
} );

describe( 'buildParseSnippet', () => {
	it( 'wraps the matched candidate in a mark element and preserves links/templates', () => {
		const text = 'He used {{lang|fr|bonjour}} in [[Paris]] yesterday.';
		const cands = findCandidates( text, 'Paris' );
		const res = buildParseSnippet( text, cands[ 0 ], 150 );
		assert.equal( res.hasMoreBefore, false );
		assert.equal( res.hasMoreAfter, false );
		assert.equal(
			res.wikitext,
			'He used {{lang|fr|bonjour}} in <mark class="dabfixer-ctx-mark">[[Paris]]</mark> yesterday.'
		);
	} );

	it( 'strips ref tags and stops at paragraph boundaries', () => {
		const text = 'First paragraph.\nSecond [[London]]<ref>Note</ref> sentence.\nThird paragraph.';
		const cands = findCandidates( text, 'London' );
		const res = buildParseSnippet( text, cands[ 0 ], 150 );
		assert.equal( res.hasMoreBefore, true );
		assert.equal( res.hasMoreAfter, true );
		assert.equal(
			res.wikitext,
			'Second <mark class="dabfixer-ctx-mark">[[London]]</mark> sentence.'
		);
	} );
} );

describe( 'htmlContextAround', () => {
	function makeText( text ) {
		return { nodeType: 3, textContent: text };
	}

	function makeEl( tag, children = [] ) {
		const el = {
			nodeType: 1,
			tagName: tag.toUpperCase(),
			childNodes: children.slice(),
			get textContent() {
				return this.childNodes.map( ( c ) => c.textContent ).join( '' );
			},
			removeChild( child ) {
				const idx = this.childNodes.indexOf( child );
				if ( idx !== -1 ) {
					this.childNodes.splice( idx, 1 );
				}
			},
			querySelectorAll() {
				return [];
			}
		};
		return el;
	}

	function makeFrag( children, ignoredEls = [] ) {
		return {
			nodeType: 11,
			childNodes: children.slice(),
			get textContent() {
				return this.childNodes.map( ( c ) => c.textContent ).join( '' );
			},
			removeChild( child ) {
				const idx = this.childNodes.indexOf( child );
				if ( idx !== -1 ) {
					this.childNodes.splice( idx, 1 );
				}
			},
			querySelectorAll() {
				return ignoredEls;
			}
		};
	}

	function withMockRange( beforeFrag, afterFrag, fn ) {
		let call = 0;
		globalThis.document = {
			createRange() {
				call++;
				const frag = call === 1 ? beforeFrag : afterFrag;
				return {
					setStart() {},
					setEndBefore() {},
					setStartAfter() {},
					setEnd() {},
					cloneContents() {
						return frag;
					}
				};
			}
		};
		try {
			fn();
		} finally {
			delete globalThis.document;
		}
	}

	it( 'preserves inline HTML and strips ignored elements when within maxChars', () => {
		let refRemoved = false;
		const ignoredRef = {
			remove() {
				refRemoved = true;
			}
		};
		const link = makeEl( 'a', [ makeText( 'France' ) ] );
		const beforeFrag = makeFrag( [ makeText( 'He visited ' ) ], [ ignoredRef ] );
		const afterFrag = makeFrag( [ makeText( ' in ' ), link, makeText( '.' ) ] );
		const block = { childNodes: [] };
		const el = {
			textContent: 'Paris',
			closest() {
				return block;
			}
		};

		withMockRange( beforeFrag, afterFrag, () => {
			const ctx = htmlContextAround( el, 150 );
			assert.equal( refRemoved, true );
			assert.equal( ctx.hasMoreBefore, false );
			assert.equal( ctx.hasMoreAfter, false );
			assert.equal( ctx.label, 'Paris' );
			assert.equal( ctx.before.textContent, 'He visited ' );
			assert.equal( ctx.after.textContent, ' in France.' );
			assert.equal( ctx.after.childNodes[ 1 ].tagName, 'A' );
		} );
	} );

	it( 'trims long text nodes on word boundaries and drops out-of-budget siblings', () => {
		const farBefore = makeEl( 'a', [ makeText( 'FarLink' ) ] );
		const nearBefore = makeText( 'alpha beta gamma delta epsilon ' );
		const nearAfter = makeText( ' kappa lambda mu nu xi omicron' );
		const farAfter = makeEl( 'span', [ makeText( 'TailTemplate' ) ] );

		const beforeFrag = makeFrag( [ farBefore, nearBefore ] );
		const afterFrag = makeFrag( [ nearAfter, farAfter ] );
		const block = { childNodes: [] };
		const el = {
			textContent: 'Cairo',
			closest() {
				return block;
			}
		};

		withMockRange( beforeFrag, afterFrag, () => {
			const ctx = htmlContextAround( el, 20 );
			assert.equal( ctx.hasMoreBefore, true );
			assert.equal( ctx.hasMoreAfter, true );
			assert.equal( ctx.before.childNodes.length, 1 );
			assert.ok( ctx.before.textContent.endsWith( 'epsilon ' ) );
			assert.ok( !ctx.before.textContent.includes( 'FarLink' ) );
			assert.equal( ctx.after.childNodes.length, 1 );
			assert.ok( ctx.after.textContent.startsWith( ' kappa' ) );
			assert.ok( !ctx.after.textContent.includes( 'TailTemplate' ) );
		} );
	} );
} );
