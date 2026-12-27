import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from './firebase';

/**
 * Exact OAuth scopes configured for Gmail, Google Tasks, and Google Contacts (People API).
 * Kept in sync with the applet OAuth client configuration.
 */
export const WORKSPACE_SCOPES = [
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.addons.current.action.compose',
  'https://www.googleapis.com/auth/gmail.addons.current.message.action',
  'https://www.googleapis.com/auth/gmail.addons.current.message.metadata',
  'https://www.googleapis.com/auth/gmail.addons.current.message.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.insert',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/gmail.metadata',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/gmail.settings.sharing',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
  'https://www.googleapis.com/auth/user.addresses.read',
  'https://www.googleapis.com/auth/user.birthday.read',
  'https://www.googleapis.com/auth/user.emails.read',
  'https://www.googleapis.com/auth/user.gender.read',
  'https://www.googleapis.com/auth/user.organization.read',
  'https://www.googleapis.com/auth/user.phonenumbers.read',
] as const;

// Access token is strictly kept in memory (never written to localStorage or sessionStorage).
let cachedWorkspaceAccessToken: string | null = null;
let cachedWorkspaceUid: string | null = null;
let isWorkspaceSigningIn = false;

export function getWorkspaceAccessToken(): string | null {
  if (!auth.currentUser || auth.currentUser.uid !== cachedWorkspaceUid) {
    return null;
  }
  return cachedWorkspaceAccessToken;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceAccessToken = null;
  cachedWorkspaceUid = null;
}

export function initWorkspaceAuthListener(
  onUpdate: (state: { user: User | null; accessToken: string | null }) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      clearWorkspaceAccessToken();
      onUpdate({ user: null, accessToken: null });
      return;
    }
    if (cachedWorkspaceAccessToken && cachedWorkspaceUid === user.uid) {
      onUpdate({ user, accessToken: cachedWorkspaceAccessToken });
      return;
    }
    if (!isWorkspaceSigningIn) {
      if (cachedWorkspaceUid && cachedWorkspaceUid !== user.uid) {
        clearWorkspaceAccessToken();
      }
      onUpdate({ user, accessToken: null });
    }
  });
}

export async function connectGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string;
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  const customParams: Record<string, string> = {
    prompt: 'consent',
    include_granted_scopes: 'true',
  };
  if (auth.currentUser?.email) {
    customParams.login_hint = auth.currentUser.email;
  }
  provider.setCustomParameters(customParams);

  isWorkspaceSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google did not return an access token. Please allow pop-ups and grant permissions.'
      );
    }
    cachedWorkspaceAccessToken = credential.accessToken;
    cachedWorkspaceUid = result.user.uid;
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isWorkspaceSigningIn = false;
  }
}

export class WorkspaceApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'WorkspaceApiError';
    this.status = status;
  }
}

async function workspaceFetch<T>(
  accessToken: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), 12000);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new WorkspaceApiError('Google Workspace request timed out. Please retry.', 504);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const errJson = (await res.json()) as { error?: { message?: string } | string };
      if (typeof errJson?.error === 'string') {
        detail = errJson.error;
      } else if (errJson?.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // Ignore non-JSON error body
    }
    if (res.status === 401) {
      clearWorkspaceAccessToken();
      throw new WorkspaceApiError(
        'Your Google Workspace session expired. Please reconnect your Google account.',
        401
      );
    }
    if (res.status === 403) {
      throw new WorkspaceApiError(
        detail || 'Missing permission for this Google Workspace action. Please reconnect and approve access.',
        403
      );
    }
    throw new WorkspaceApiError(
      detail || `Google Workspace request failed (HTTP ${res.status}).`,
      res.status
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

// ---------- Pure helpers (unit-testable) ----------

const SAFE_GOOGLE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_CONTACT_RESOURCE_RE = /^people\/[a-zA-Z0-9_-]{1,128}$/;
const SAFE_EMAIL_ADDR_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-zA-Z0-9.-]{1,190}\.[a-zA-Z]{2,24}$/;

export function sanitizeEmailHeader(value: string): string {
  return value.replace(/[\r\n\u0000]+/g, ' ').trim();
}

export function validateGoogleId(id: string, label: string): string {
  const clean = (id || '').trim();
  if (!SAFE_GOOGLE_ID_RE.test(clean)) {
    throw new WorkspaceApiError(`Invalid ${label} identifier.`, 400);
  }
  return clean;
}

export function validateContactResourceName(resourceName: string): string {
  const clean = (resourceName || '').trim();
  if (!SAFE_CONTACT_RESOURCE_RE.test(clean)) {
    throw new WorkspaceApiError('Invalid Google Contact identifier.', 400);
  }
  return clean;
}

export function validateEmailAddress(raw: string): string {
  const clean = sanitizeEmailHeader(raw);
  if (!SAFE_EMAIL_ADDR_RE.test(clean)) {
    throw new WorkspaceApiError('Please enter a valid recipient email address.', 400);
  }
  return clean;
}

export function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64UrlUtf8(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildRawRfc2822Email(input: {
  to: string;
  subject: string;
  body: string;
}): string {
  const safeTo = sanitizeEmailHeader(input.to);
  const safeSubject = sanitizeEmailHeader(input.subject);
  const safeBody = input.body.replace(/\r?\n/g, '\r\n');
  const rfc = [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    safeBody,
  ].join('\r\n');
  return encodeBase64UrlUtf8(rfc);
}

interface GmailHeader {
  name?: string;
  value?: string;
}

interface GmailPart {
  mimeType?: string;
  headers?: GmailHeader[];
  body?: { data?: string };
  parts?: GmailPart[];
}

export function extractHeaderValue(
  headers: GmailHeader[] | undefined,
  name: string
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  const match = headers.find((h) => (h.name || '').toLowerCase() === target);
  return match?.value || '';
}

export function extractPlainTextFromPayload(payload?: GmailPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    try {
      return decodeBase64UrlUtf8(payload.body.data);
    } catch {
      return '';
    }
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const found = extractPlainTextFromPayload(part);
      if (found) return found;
    }
  }
  if (payload.body?.data) {
    try {
      return decodeBase64UrlUtf8(payload.body.data);
    } catch {
      return '';
    }
  }
  return '';
}

// ---------- Gmail API ----------

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  unread: boolean;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  to: string;
  bodyText: string;
}

export async function listGmailMessages(
  accessToken: string,
  options: { query?: string; maxResults?: number } = {}
): Promise<GmailMessageSummary[]> {
  const params = new URLSearchParams({
    maxResults: String(options.maxResults ?? 15),
    labelIds: 'INBOX',
  });
  if (options.query?.trim()) {
    params.set('q', options.query.trim());
  }

  const listData = await workspaceFetch<{ messages?: { id: string; threadId: string }[] }>(
    accessToken,
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`
  );
  const refs = listData.messages ?? [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.slice(0, 15).map((ref) =>
      workspaceFetch<{
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: string[];
        payload?: GmailPart;
      }>(
        accessToken,
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
          ref.id
        )}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
      )
    )
  );

  return details.map((msg) => ({
    id: msg.id,
    threadId: msg.threadId,
    subject: extractHeaderValue(msg.payload?.headers, 'Subject') || '(No subject)',
    from: extractHeaderValue(msg.payload?.headers, 'From') || 'Unknown sender',
    date: extractHeaderValue(msg.payload?.headers, 'Date'),
    snippet: msg.snippet || '',
    unread: Boolean(msg.labelIds?.includes('UNREAD')),
  }));
}

export async function getGmailMessage(
  accessToken: string,
  messageId: string
): Promise<GmailMessageDetail> {
  const safeId = validateGoogleId(messageId, 'message');
  const msg = await workspaceFetch<{
    id: string;
    threadId: string;
    snippet?: string;
    labelIds?: string[];
    payload?: GmailPart;
  }>(
    accessToken,
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
      safeId
    )}?format=full`
  );
  const bodyText = extractPlainTextFromPayload(msg.payload) || msg.snippet || '';
  return {
    id: msg.id,
    threadId: msg.threadId,
    subject: extractHeaderValue(msg.payload?.headers, 'Subject') || '(No subject)',
    from: extractHeaderValue(msg.payload?.headers, 'From') || 'Unknown sender',
    to: extractHeaderValue(msg.payload?.headers, 'To'),
    date: extractHeaderValue(msg.payload?.headers, 'Date'),
    snippet: msg.snippet || '',
    unread: Boolean(msg.labelIds?.includes('UNREAD')),
    bodyText,
  };
}

export async function sendGmailMessage(
  accessToken: string,
  input: { to: string; subject: string; body: string }
): Promise<{ id: string }> {
  const safeTo = validateEmailAddress(input.to);
  const safeSubject = sanitizeEmailHeader(input.subject);
  if (!safeSubject) {
    throw new WorkspaceApiError('Email subject is required.', 400);
  }
  const raw = buildRawRfc2822Email({
    to: safeTo,
    subject: safeSubject,
    body: input.body,
  });
  return workspaceFetch<{ id: string }>(
    accessToken,
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      body: JSON.stringify({ raw }),
    }
  );
}

export async function trashGmailMessage(
  accessToken: string,
  messageId: string
): Promise<void> {
  const safeId = validateGoogleId(messageId, 'message');
  await workspaceFetch(
    accessToken,
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
      safeId
    )}/trash`,
    { method: 'POST' }
  );
}

// ---------- Google Tasks API ----------

export interface GoogleTaskList {
  id: string;
  title: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  status: 'needsAction' | 'completed';
  updated?: string;
}

export async function listTaskLists(accessToken: string): Promise<GoogleTaskList[]> {
  const data = await workspaceFetch<{ items?: GoogleTaskList[] }>(
    accessToken,
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=25'
  );
  return data.items ?? [];
}

export async function listTasks(
  accessToken: string,
  taskListId: string
): Promise<GoogleTaskItem[]> {
  const safeListId = validateGoogleId(taskListId, 'task list');
  const params = new URLSearchParams({
    showCompleted: 'true',
    showHidden: 'false',
    maxResults: '50',
  });
  const data = await workspaceFetch<{ items?: GoogleTaskItem[] }>(
    accessToken,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      safeListId
    )}/tasks?${params.toString()}`
  );
  return (data.items ?? []).filter((item) => Boolean(item.title?.trim()));
}

export async function createTask(
  accessToken: string,
  taskListId: string,
  input: { title: string; notes?: string; dueDate?: string }
): Promise<GoogleTaskItem> {
  const safeListId = validateGoogleId(taskListId, 'task list');
  const payload: Record<string, string> = { title: input.title.trim() };
  if (input.notes?.trim()) payload.notes = input.notes.trim();
  if (input.dueDate?.trim()) payload.due = `${input.dueDate.trim()}T00:00:00.000Z`;
  return workspaceFetch<GoogleTaskItem>(
    accessToken,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(safeListId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateTaskStatus(
  accessToken: string,
  taskListId: string,
  taskId: string,
  status: 'needsAction' | 'completed'
): Promise<GoogleTaskItem> {
  const safeListId = validateGoogleId(taskListId, 'task list');
  const safeTaskId = validateGoogleId(taskId, 'task');
  return workspaceFetch<GoogleTaskItem>(
    accessToken,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      safeListId
    )}/tasks/${encodeURIComponent(safeTaskId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        completed: status === 'completed' ? new Date().toISOString() : null,
      }),
    }
  );
}

export async function deleteTask(
  accessToken: string,
  taskListId: string,
  taskId: string
): Promise<void> {
  const safeListId = validateGoogleId(taskListId, 'task list');
  const safeTaskId = validateGoogleId(taskId, 'task');
  await workspaceFetch(
    accessToken,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      safeListId
    )}/tasks/${encodeURIComponent(safeTaskId)}`,
    { method: 'DELETE' }
  );
}

// ---------- Google Contacts (People API) ----------

export interface GoogleContactItem {
  resourceName: string;
  etag?: string;
  displayName: string;
  email: string;
  phone: string;
  organization: string;
}

interface PeoplePerson {
  resourceName: string;
  etag?: string;
  names?: { displayName?: string; givenName?: string; familyName?: string }[];
  emailAddresses?: { value?: string }[];
  phoneNumbers?: { value?: string }[];
  organizations?: { name?: string }[];
}

function mapPerson(person: PeoplePerson): GoogleContactItem {
  return {
    resourceName: person.resourceName,
    etag: person.etag,
    displayName: person.names?.[0]?.displayName || 'Unnamed contact',
    email: person.emailAddresses?.[0]?.value || '',
    phone: person.phoneNumbers?.[0]?.value || '',
    organization: person.organizations?.[0]?.name || '',
  };
}

export async function listContacts(accessToken: string): Promise<GoogleContactItem[]> {
  const params = new URLSearchParams({
    personFields: 'names,emailAddresses,phoneNumbers,organizations',
    pageSize: '100',
    sortOrder: 'FIRST_NAME_ASCENDING',
  });
  const data = await workspaceFetch<{ connections?: PeoplePerson[] }>(
    accessToken,
    `https://people.googleapis.com/v1/people/me/connections?${params.toString()}`
  );
  return (data.connections ?? []).map(mapPerson);
}

export async function createContact(
  accessToken: string,
  input: {
    givenName: string;
    familyName?: string;
    email?: string;
    phone?: string;
    organization?: string;
  }
): Promise<GoogleContactItem> {
  const body: Record<string, unknown> = {
    names: [
      {
        givenName: input.givenName.trim(),
        familyName: input.familyName?.trim() || '',
      },
    ],
  };
  if (input.email?.trim()) {
    body.emailAddresses = [{ value: input.email.trim() }];
  }
  if (input.phone?.trim()) {
    body.phoneNumbers = [{ value: input.phone.trim() }];
  }
  if (input.organization?.trim()) {
    body.organizations = [{ name: input.organization.trim() }];
  }

  const created = await workspaceFetch<PeoplePerson>(
    accessToken,
    'https://people.googleapis.com/v1/people:createContact?personFields=names,emailAddresses,phoneNumbers,organizations',
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
  return mapPerson(created);
}

export async function updateContact(
  accessToken: string,
  contact: GoogleContactItem,
  input: {
    givenName: string;
    familyName?: string;
    email?: string;
    phone?: string;
    organization?: string;
  }
): Promise<GoogleContactItem> {
  const safeResourceName = validateContactResourceName(contact.resourceName);
  const updateFields = ['names', 'emailAddresses', 'phoneNumbers', 'organizations'];
  const body: Record<string, unknown> = {
    etag: contact.etag,
    names: [
      {
        givenName: input.givenName.trim(),
        familyName: input.familyName?.trim() || '',
      },
    ],
    emailAddresses: input.email?.trim() ? [{ value: input.email.trim() }] : [],
    phoneNumbers: input.phone?.trim() ? [{ value: input.phone.trim() }] : [],
    organizations: input.organization?.trim() ? [{ name: input.organization.trim() }] : [],
  };

  const updated = await workspaceFetch<PeoplePerson>(
    accessToken,
    `https://people.googleapis.com/v1/${safeResourceName}:updateContact?updatePersonFields=${updateFields.join(
      ','
    )}&personFields=${updateFields.join(',')}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
  return mapPerson(updated);
}

export async function deleteContact(
  accessToken: string,
  resourceName: string
): Promise<void> {
  const safeResourceName = validateContactResourceName(resourceName);
  await workspaceFetch(
    accessToken,
    `https://people.googleapis.com/v1/${safeResourceName}:deleteContact`,
    { method: 'DELETE' }
  );
}

// ---------- Cloud SQL Activity Audit Log API ----------

export interface WorkspaceActivityLog {
  id: number;
  service: 'gmail' | 'tasks' | 'contacts';
  action: string;
  summary: string;
  createdAt: string | null;
}

export async function fetchWorkspaceActivityLogs(): Promise<WorkspaceActivityLog[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) return [];
  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/workspace/activity', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    throw new Error('Unable to load activity history.');
  }
  const data = (await res.json()) as { logs?: WorkspaceActivityLog[] };
  return data.logs ?? [];
}

export async function logWorkspaceActivity(input: {
  service: 'gmail' | 'tasks' | 'contacts';
  action: string;
  summary: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const idToken = await currentUser.getIdToken();
  await fetch('/api/workspace/activity', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
}
