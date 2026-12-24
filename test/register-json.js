import './require-context.js';
import { register } from 'node:module';

register( './json-loader.js', import.meta.url );
