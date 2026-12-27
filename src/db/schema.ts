import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const workspaceActivityLogs = pgTable('workspace_activity_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  service: text('service').notNull(), // 'gmail' | 'tasks' | 'contacts'
  action: text('action').notNull(),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  workspaceActivityLogs: many(workspaceActivityLogs),
}));

export const workspaceActivityLogsRelations = relations(
  workspaceActivityLogs,
  ({ one }) => ({
    user: one(users, {
      fields: [workspaceActivityLogs.userId],
      references: [users.id],
    }),
  })
);
