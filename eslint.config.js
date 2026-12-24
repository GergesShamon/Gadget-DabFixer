'use strict';

const wikimedia = require( 'eslint-config-wikimedia/flat' );
const globals = require( 'globals' );

module.exports = [
	...wikimedia( 'client' ),
	{
		languageOptions: {
			ecmaVersion: 2020,
			sourceType: 'module',
			globals: {
				...globals.browser,
				mw: 'readonly',
				OO: 'readonly',
				$: 'readonly'
			}
		},
		rules: {
			'no-var': 'error',
			'prefer-const': 'error',
			'es-x/no-async-functions': 'off',
			'es-x/no-async-iteration': 'off',
			'es-x/no-promise-prototype-finally': 'off',
			'es-x/no-regexp-unicode-property-escapes': 'off',
			'es-x/no-object-values': 'off',
			'jsdoc/tag-lines': 'off',
			'jsdoc/require-param': 'off',
			'jsdoc/require-returns': 'off',
			'jsdoc/valid-types': 'off',
			'security/detect-unsafe-regex': 'off',
			'security/detect-non-literal-regexp': 'off',
			'no-console': 'off',
			'no-bitwise': 'off',
			'no-multi-spaces': 'error',
			'key-spacing': 'error',
			'max-len': [ 'warn', { code: 120, ignoreRegExpLiterals: true } ]
		}
	},
	{
		files: [ 'test/**' ],
		languageOptions: {
			ecmaVersion: 2022,
			globals: {
				...globals.node
			}
		},
		rules: {
			'es-x/no-array-prototype-includes': 'off',
			'es-x/no-global-this': 'off',
			'es-x/no-import-meta': 'off'
		}
	}
];
