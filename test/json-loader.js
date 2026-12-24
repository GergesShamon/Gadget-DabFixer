/**
 * Custom loader hook to automatically enable JSON module imports in Node.js ESM tests.
 */
export async function load( url, context, nextLoad ) {
	if ( url.endsWith( '.json' ) ) {
		return nextLoad( url, Object.assign( {}, context, {
			importAttributes: { type: 'json' }
		} ) );
	}
	return nextLoad( url, context );
}
