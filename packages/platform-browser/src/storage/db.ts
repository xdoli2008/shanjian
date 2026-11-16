import { openDB } from 'idb';
import type { IDBPDatabase } from 'idb';
import type { ShanjianDatabase } from './schema';
import { databaseVersion } from './schema';
import { RepositoryError, repositoryError } from '@shanjian/core/ports/errors';

export async function openShanjianDb(name: string, onProblem: (error: RepositoryError) => void): Promise<IDBPDatabase<ShanjianDatabase>> {
  try {
    return await openDB<ShanjianDatabase>(name, databaseVersion, {
      upgrade(database, oldVersion) {
        if (oldVersion === 0) {
          const records = database.createObjectStore('records');
          records.createIndex('by-space', 'spaceId');
          records.createIndex('by-source-url', ['spaceId', 'canonicalUrl'], { unique: true });
          database.createObjectStore('spaces');
          database.createObjectStore('meta');
          for (const storeName of ['attachments', 'backups', 'operations'] as const) {
            database.createObjectStore(storeName).createIndex('by-space', 'spaceId');
          }
        }
        if (oldVersion < 2) database.createObjectStore('operationHistory').createIndex('by-space', 'spaceId');
      },
      blocked() { onProblem(new RepositoryError('STORAGE_BLOCKED', 'Another tab is blocking the database upgrade. Close the other Shanjian tab and retry.')); },
      blocking(_currentVersion, _blockedVersion, event) {
        const target = event.target;
        if (target instanceof IDBDatabase) target.close();
        onProblem(new RepositoryError('CONNECTION_CLOSED', 'A newer database version is opening. Reload this tab before writing.'));
      },
      terminated() { onProblem(new RepositoryError('CONNECTION_CLOSED', 'The browser closed the database connection. Reconnect before retrying; the draft is retained.')); }
    });
  } catch (error) { throw repositoryError(error); }
}
