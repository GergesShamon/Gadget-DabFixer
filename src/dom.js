/**
 * src/dom.js — Shared DOM context and traversal helpers.
 */

/** Selector matching standard block-level text containers */
const CONTAINING_BLOCK_SELECTOR =
	'p, li, td, th, dd, dt, caption, div, h1, h2, h3, h4, h5, h6';

/**
 * Finds the closest containing block element for an element, falling back to its parent.
 * @param {Element} element
 * @return {Element}
 */
export function getContainingBlock( element ) {
	return element.closest( CONTAINING_BLOCK_SELECTOR ) || element.parentNode;
}

/**
 * Strips non-content elements (references, styles, scripts, edit links) from a cloned element.
 * @param {Element} element
 * @return {Element}
 */
export function stripIgnoredElements( element ) {
	element.querySelectorAll( 'sup.reference, style, script, .mw-editsection' )
		.forEach( ( el ) => {
			el.remove();
		} );
	return element;
}

/**
 * Extracts cleaned text content from a DOM Range.
 * @param {Range} range
 * @param {boolean} [collapseWhitespace=true] Whether to collapse whitespace to single spaces (true)
 *   or strip all whitespace for wikitext character alignment (false).
 * @return {string}
 */
export function getCleanRangeText( range, collapseWhitespace = true ) {
	const div = document.createElement( 'div' );
	div.appendChild( range.cloneContents() );
	stripIgnoredElements( div );
	return collapseWhitespace ?
		div.textContent.replace( /\s+/g, ' ' ) :
		div.textContent.replace( /\s+/g, '' );
}

/**
 * Extracts visible text before and after an element within its containing block.
 * @param {Element} element The anchor element to measure around
 * @param {number} n Max characters to return in each direction
 * @param {boolean} [collapseWhitespace=true] Collapse whitespace to single spaces (true)
 *   or strip all whitespace for wikitext alignment (false)
 * @return {{before: string, after: string}}
 */
export function textAround( element, n, collapseWhitespace = true ) {
	const block = getContainingBlock( element );
	const r1 = document.createRange();
	r1.setStart( block, 0 );
	r1.setEndBefore( element );

	const r2 = document.createRange();
	r2.setStartAfter( element );
	r2.setEnd( block, block.childNodes.length );

	return {
		before: getCleanRangeText( r1, collapseWhitespace ).slice( -n ),
		after: getCleanRangeText( r2, collapseWhitespace ).slice( 0, n )
	};
}

/**
 * Recursively trims a DOM fragment to keep at most `maxChars` characters of text
 * either from the end (before a link) or from the start (after a link), while
 * preserving inline elements (links, templates, formatting).
 * @param {Node} root Node whose childNodes are trimmed in place
 * @param {number} maxChars Maximum text characters to keep
 * @param {boolean} fromEnd True to keep the trailing `maxChars`, false for leading
 * @return {boolean} Whether any content was truncated
 */
function trimFragment( root, maxChars, fromEnd ) {
	const state = { used: 0, truncated: false };

	function walk( node ) {
		const children = Array.from( node.childNodes );
		if ( fromEnd ) {
			children.reverse();
		}
		for ( const child of children ) {
			if ( state.truncated ) {
				node.removeChild( child );
				continue;
			}
			if ( child.nodeType === 3 ) { // Node.TEXT_NODE
				const text = child.textContent || '';
				const remaining = maxChars - state.used;
				if ( text.length <= remaining ) {
					state.used += text.length;
				} else {
					if ( fromEnd ) {
						child.textContent = text.slice( -remaining ).replace( /^\s*\S+\s+/, '' );
					} else {
						child.textContent = text.slice( 0, remaining ).replace( /\s+\S*$/, '' );
					}
					state.used = maxChars;
					state.truncated = true;
				}
			} else if ( child.childNodes && child.childNodes.length ) {
				walk( child );
			} else {
				const text = child.textContent || '';
				const remaining = maxChars - state.used;
				if ( text.length <= remaining ) {
					state.used += text.length;
				} else {
					node.removeChild( child );
					state.truncated = true;
				}
			}
		}
	}

	walk( root );
	return state.truncated;
}

/**
 * Clones the already-parsed HTML around an anchor element within its containing block,
 * strips non-content elements, and trims outer edges to roughly `maxChars` characters.
 * Preserves rendered templates, links, and inline formatting with zero API calls.
 * @param {Element} element The clicked anchor element
 * @param {number} [maxChars=150] Max visible characters to keep before and after
 * @return {{before: DocumentFragment, label: string, after: DocumentFragment,
 *   hasMoreBefore: boolean, hasMoreAfter: boolean}}
 */
export function htmlContextAround( element, maxChars = 150 ) {
	const block = getContainingBlock( element );

	const r1 = document.createRange();
	r1.setStart( block, 0 );
	r1.setEndBefore( element );

	const r2 = document.createRange();
	r2.setStartAfter( element );
	r2.setEnd( block, block.childNodes.length );

	const before = r1.cloneContents();
	const after = r2.cloneContents();

	stripIgnoredElements( before );
	stripIgnoredElements( after );

	const hasMoreBefore = trimFragment( before, maxChars, true );
	const hasMoreAfter = trimFragment( after, maxChars, false );

	return {
		before,
		label: element.textContent || '',
		after,
		hasMoreBefore,
		hasMoreAfter
	};
}
