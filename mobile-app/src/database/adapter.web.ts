import LokiJSAdapter from '@nozbe/watermelondb/adapters/lokijs';
import { schema } from './schema';
import { migrations } from './migrations';

export const adapter = new LokiJSAdapter({
    schema,
    migrations,
    useWebWorker: false, // Set to true if a worker file is set up
    useIncrementalIndexedDB: true,
    dbName: 'vansales_db',
    onSetUpError: (error) => {
        console.error('Database setup error:', error);
    },
});
