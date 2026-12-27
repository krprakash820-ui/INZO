import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users, workspaceActivityLogs } from './schema.ts';

export type WorkspaceServiceName = 'gmail' | 'tasks' | 'contacts';

export async function getOrCreateUser(uid: string, email: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getWorkspaceActivityForUid(uid: string, maxRows = 25) {
  try {
    const safeLimit = Math.min(Math.max(1, Math.trunc(maxRows)), 50);
    return await db
      .select({
        id: workspaceActivityLogs.id,
        service: workspaceActivityLogs.service,
        action: workspaceActivityLogs.action,
        summary: workspaceActivityLogs.summary,
        createdAt: workspaceActivityLogs.createdAt,
      })
      .from(workspaceActivityLogs)
      .innerJoin(users, eq(workspaceActivityLogs.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(workspaceActivityLogs.createdAt))
      .limit(safeLimit);
  } catch (error) {
    console.error('Database workspace activity fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function recordWorkspaceActivity(input: {
  uid: string;
  email: string;
  service: WorkspaceServiceName;
  action: string;
  summary: string;
}) {
  try {
    const userRow = await getOrCreateUser(input.uid, input.email);
    const inserted = await db
      .insert(workspaceActivityLogs)
      .values({
        userId: userRow.id,
        service: input.service,
        action: input.action.trim().slice(0, 60),
        summary: input.summary.trim().slice(0, 240),
      })
      .returning({
        id: workspaceActivityLogs.id,
        service: workspaceActivityLogs.service,
        action: workspaceActivityLogs.action,
        summary: workspaceActivityLogs.summary,
        createdAt: workspaceActivityLogs.createdAt,
      });
    return inserted[0];
  } catch (error) {
    console.error('Database workspace activity insert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
