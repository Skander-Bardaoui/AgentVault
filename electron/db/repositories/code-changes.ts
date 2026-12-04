import type { CodeChangeDto } from '../../channels';
import type { NewCodeChange } from '../models';
import { mapCodeChangeRow } from '../prompt-loader';
import { newId } from '../time';
import type { SqliteDatabase, SqliteStatement } from '../types';

interface CodeChangeRow {
  id: string;
  file_change_id: string;
  symbol_name: string;
  symbol_type: string;
  change_type: string;
  old_code: string | null;
  new_code: string | null;
}

const SELECT = `SELECT id, file_change_id, symbol_name, symbol_type, change_type, old_code, new_code
  FROM code_changes`;

export class CodeChangesRepository {
  private readonly byIdStatement: SqliteStatement<[string], CodeChangeRow>;

  constructor(private readonly db: SqliteDatabase) {
    this.byIdStatement = db.prepare(`${SELECT} WHERE id = ?`);
  }

  listByFileChange(fileChangeId: string): CodeChangeDto[] {
    return this.db
      .prepare<[string], CodeChangeRow>(
        `${SELECT} WHERE file_change_id = ? ORDER BY rowid ASC`,
      )
      .all(fileChangeId)
      .map(mapCodeChangeRow);
  }

  getById(id: string): CodeChangeDto | null {
    const row = this.byIdStatement.get(id);
    return row ? mapCodeChangeRow(row) : null;
  }

  create(input: NewCodeChange): CodeChangeDto {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO code_changes
           (id, file_change_id, symbol_name, symbol_type, change_type, old_code, new_code)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.fileChangeId,
        input.symbolName,
        input.symbolType,
        input.changeType,
        input.oldCode ?? null,
        input.newCode ?? null,
      );
    const created = this.getById(id);
    if (!created) {
      throw new Error(`Code change ${id} was not found after write`);
    }
    return created;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM code_changes WHERE id = ?').run(id).changes > 0;
  }
}
