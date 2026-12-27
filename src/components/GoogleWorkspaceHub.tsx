import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CheckSquare,
  Circle,
  Edit3,
  History,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  WorkspaceApiError,
  clearWorkspaceAccessToken,
  connectGoogleWorkspace,
  createContact,
  createTask,
  deleteContact,
  deleteTask,
  fetchWorkspaceActivityLogs,
  getGmailMessage,
  getWorkspaceAccessToken,
  initWorkspaceAuthListener,
  listContacts,
  listGmailMessages,
  listTaskLists,
  listTasks,
  logWorkspaceActivity,
  sendGmailMessage,
  trashGmailMessage,
  updateContact,
  updateTaskStatus,
  validateEmailAddress,
  type GmailMessageDetail,
  type GmailMessageSummary,
  type GoogleContactItem,
  type GoogleTaskItem,
  type GoogleTaskList,
  type WorkspaceActivityLog,
} from '../lib/googleWorkspace';

type WorkspaceTab = 'gmail' | 'tasks' | 'contacts';

interface PendingConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
}

function GoogleMarkIcon() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-5 h-5 shrink-0 block"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

function splitName(displayName: string): { givenName: string; familyName: string } {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { givenName: '', familyName: '' };
  if (parts.length === 1) return { givenName: parts[0], familyName: '' };
  return { givenName: parts[0], familyName: parts.slice(1).join(' ') };
}

export function GoogleWorkspaceHub() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [connectedEmail, setConnectedEmail] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('gmail');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Activity history (persisted per authenticated user)
  const [activityLogs, setActivityLogs] = useState<WorkspaceActivityLog[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  // Gmail state
  const [gmailQuery, setGmailQuery] = useState('');
  const [gmailLoading, setGmailLoading] = useState(false);
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [selectedMessage, setSelectedMessage] = useState<GmailMessageDetail | null>(null);
  const [messageDetailLoading, setMessageDetailLoading] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');

  // Tasks state
  const [taskLists, setTaskLists] = useState<GoogleTaskList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskNotes, setNewTaskNotes] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');

  // Contacts state
  const [contacts, setContacts] = useState<GoogleContactItem[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [contactFormOpen, setContactFormOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<GoogleContactItem | null>(null);
  const [contactGivenName, setContactGivenName] = useState('');
  const [contactFamilyName, setContactFamilyName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactOrg, setContactOrg] = useState('');

  const handleApiError = useCallback((err: unknown, fallback: string) => {
    if (err instanceof WorkspaceApiError && err.status === 401) {
      setAccessToken(null);
      setAuthNotice(err.message);
      setErrorBanner(null);
      return;
    }
    setErrorBanner(err instanceof Error ? err.message : fallback);
  }, []);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const logs = await fetchWorkspaceActivityLogs();
      setActivityLogs(logs);
    } catch {
      // Keep UI usable if history is temporarily unavailable
    } finally {
      setActivityLoading(false);
    }
  }, []);

  const recordAndRefreshActivity = useCallback(
    async (input: {
      service: 'gmail' | 'tasks' | 'contacts';
      action: string;
      summary: string;
    }) => {
      try {
        await logWorkspaceActivity(input);
        await loadActivity();
      } catch {
        // Non-blocking audit record
      }
    },
    [loadActivity]
  );

  const loadGmail = useCallback(
    async (token: string, queryText = '') => {
      setGmailLoading(true);
      setErrorBanner(null);
      try {
        const list = await listGmailMessages(token, { query: queryText, maxResults: 15 });
        setMessages(list);
      } catch (err) {
        handleApiError(err, 'Failed to load Gmail messages.');
      } finally {
        setGmailLoading(false);
      }
    },
    [handleApiError]
  );

  const loadTasksForList = useCallback(
    async (token: string, listId: string) => {
      if (!listId) return;
      setTasksLoading(true);
      setErrorBanner(null);
      try {
        const items = await listTasks(token, listId);
        setTasks(items);
      } catch (err) {
        handleApiError(err, 'Failed to load Google Tasks.');
      } finally {
        setTasksLoading(false);
      }
    },
    [handleApiError]
  );

  const loadTaskListsAndTasks = useCallback(
    async (token: string, preferredListId?: string) => {
      setTasksLoading(true);
      setErrorBanner(null);
      try {
        const lists = await listTaskLists(token);
        setTaskLists(lists);
        const nextId =
          preferredListId && lists.some((l) => l.id === preferredListId)
            ? preferredListId
            : lists[0]?.id || '';
        setSelectedListId(nextId);
        if (nextId) {
          const items = await listTasks(token, nextId);
          setTasks(items);
        } else {
          setTasks([]);
        }
      } catch (err) {
        handleApiError(err, 'Failed to load Google Task lists.');
      } finally {
        setTasksLoading(false);
      }
    },
    [handleApiError]
  );

  const loadContacts = useCallback(
    async (token: string) => {
      setContactsLoading(true);
      setErrorBanner(null);
      try {
        const items = await listContacts(token);
        setContacts(items);
      } catch (err) {
        handleApiError(err, 'Failed to load Google Contacts.');
      } finally {
        setContactsLoading(false);
      }
    },
    [handleApiError]
  );

  useEffect(() => {
    const unsub = initWorkspaceAuthListener(({ user, accessToken: token }) => {
      setAccessToken(token);
      setConnectedEmail(user?.email || '');
      if (!user) {
        setActivityLogs([]);
      }
      setIsCheckingAuth(false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  useEffect(() => {
    if (!accessToken) return;
    if (activeTab === 'gmail') {
      void loadGmail(accessToken, gmailQuery);
    } else if (activeTab === 'tasks') {
      void loadTaskListsAndTasks(accessToken, selectedListId);
    } else {
      void loadContacts(accessToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, activeTab]);

  const handleConnect = async () => {
    setIsConnecting(true);
    setAuthNotice(null);
    setErrorBanner(null);
    try {
      const result = await connectGoogleWorkspace();
      setAccessToken(result.accessToken);
      setConnectedEmail(result.user.email || '');
      setStatusBanner('Connected Google Workspace (Gmail, Tasks, and Contacts).');
      await loadActivity();
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthNotice('Sign-in was cancelled. Click below when you are ready to connect.');
      } else {
        setAuthNotice(
          err instanceof Error
            ? err.message
            : 'Sign-in was blocked or cancelled. Please allow pop-ups and try again.'
        );
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = () => {
    clearWorkspaceAccessToken();
    setAccessToken(null);
    setMessages([]);
    setSelectedMessage(null);
    setTasks([]);
    setTaskLists([]);
    setContacts([]);
    setActivityLogs([]);
    setStatusBanner('Disconnected Google Workspace session from this tab.');
  };

  const runConfirmed = async () => {
    if (!confirmation) return;
    setConfirmBusy(true);
    setErrorBanner(null);
    try {
      await confirmation.onConfirm();
      setConfirmation(null);
    } catch (err) {
      handleApiError(err, 'Action failed. Please try again.');
      setConfirmation(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleOpenMessage = async (summary: GmailMessageSummary) => {
    if (!accessToken) return;
    setMessageDetailLoading(true);
    setErrorBanner(null);
    try {
      const detail = await getGmailMessage(accessToken, summary.id);
      setSelectedMessage(detail);
    } catch (err) {
      handleApiError(err, 'Failed to read message.');
    } finally {
      setMessageDetailLoading(false);
    }
  };

  const handleComposeSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    let to: string;
    try {
      to = validateEmailAddress(composeTo);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Please enter a valid recipient email address.'
      );
      return;
    }
    const subject = composeSubject.trim();
    const body = composeBody.trim();
    if (!subject) {
      setErrorBanner('Recipient email and subject are required.');
      return;
    }
    setConfirmation({
      title: 'Send email via Gmail?',
      description: `This will send "${subject}" to ${to} from ${connectedEmail || 'your Gmail account'}.`,
      confirmLabel: 'Send Email',
      onConfirm: async () => {
        await sendGmailMessage(accessToken, { to, subject, body });
        setComposeOpen(false);
        setComposeTo('');
        setComposeSubject('');
        setComposeBody('');
        setStatusBanner(`Email sent to ${to}.`);
        await recordAndRefreshActivity({
          service: 'gmail',
          action: 'Email Sent',
          summary: `Sent "${subject}" to ${to}`,
        });
        await loadGmail(accessToken, gmailQuery);
      },
    });
  };

  const handleTrashMessage = (msg: GmailMessageSummary) => {
    if (!accessToken) return;
    setConfirmation({
      title: 'Move email to Trash?',
      description: `Move "${msg.subject}" from ${msg.from} to Gmail Trash?`,
      confirmLabel: 'Move to Trash',
      destructive: true,
      onConfirm: async () => {
        await trashGmailMessage(accessToken, msg.id);
        if (selectedMessage?.id === msg.id) {
          setSelectedMessage(null);
        }
        setStatusBanner(`Moved "${msg.subject}" to Trash.`);
        await recordAndRefreshActivity({
          service: 'gmail',
          action: 'Email Trashed',
          summary: `Moved "${msg.subject}" to Trash`,
        });
        await loadGmail(accessToken, gmailQuery);
      },
    });
  };

  const handleAddTaskSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !selectedListId) return;
    const title = newTaskTitle.trim();
    if (!title) {
      setErrorBanner('Enter a task title.');
      return;
    }
    const listTitle = taskLists.find((l) => l.id === selectedListId)?.title || 'Task list';
    setConfirmation({
      title: 'Create Google Task?',
      description: `Add "${title}" to "${listTitle}"${newTaskDue ? ` (due ${newTaskDue})` : ''}?`,
      confirmLabel: 'Create Task',
      onConfirm: async () => {
        await createTask(accessToken, selectedListId, {
          title,
          notes: newTaskNotes,
          dueDate: newTaskDue,
        });
        setNewTaskTitle('');
        setNewTaskNotes('');
        setNewTaskDue('');
        setStatusBanner(`Added task "${title}".`);
        await recordAndRefreshActivity({
          service: 'tasks',
          action: 'Task Created',
          summary: `Created "${title}" in ${listTitle}`,
        });
        await loadTasksForList(accessToken, selectedListId);
      },
    });
  };

  const handleToggleTask = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedListId) return;
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    setConfirmation({
      title: nextStatus === 'completed' ? 'Mark task completed?' : 'Reopen task?',
      description: `Update "${task.title}" to ${
        nextStatus === 'completed' ? 'Completed' : 'Needs Action'
      }?`,
      confirmLabel: nextStatus === 'completed' ? 'Mark Completed' : 'Reopen Task',
      onConfirm: async () => {
        await updateTaskStatus(accessToken, selectedListId, task.id, nextStatus);
        setStatusBanner(
          nextStatus === 'completed'
            ? `Completed "${task.title}".`
            : `Reopened "${task.title}".`
        );
        await recordAndRefreshActivity({
          service: 'tasks',
          action: nextStatus === 'completed' ? 'Task Completed' : 'Task Reopened',
          summary: `${nextStatus === 'completed' ? 'Completed' : 'Reopened'} "${task.title}"`,
        });
        await loadTasksForList(accessToken, selectedListId);
      },
    });
  };

  const handleDeleteTask = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedListId) return;
    setConfirmation({
      title: 'Delete Google Task?',
      description: `Permanently delete "${task.title}" from Google Tasks? This cannot be undone.`,
      confirmLabel: 'Delete Task',
      destructive: true,
      onConfirm: async () => {
        await deleteTask(accessToken, selectedListId, task.id);
        setStatusBanner(`Deleted task "${task.title}".`);
        await recordAndRefreshActivity({
          service: 'tasks',
          action: 'Task Deleted',
          summary: `Deleted "${task.title}"`,
        });
        await loadTasksForList(accessToken, selectedListId);
      },
    });
  };

  const openNewContactForm = () => {
    setEditingContact(null);
    setContactGivenName('');
    setContactFamilyName('');
    setContactEmail('');
    setContactPhone('');
    setContactOrg('');
    setContactFormOpen(true);
  };

  const openEditContactForm = (contact: GoogleContactItem) => {
    const { givenName, familyName } = splitName(contact.displayName);
    setEditingContact(contact);
    setContactGivenName(givenName);
    setContactFamilyName(familyName);
    setContactEmail(contact.email);
    setContactPhone(contact.phone);
    setContactOrg(contact.organization);
    setContactFormOpen(true);
  };

  const handleSaveContactSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    const givenName = contactGivenName.trim();
    if (!givenName) {
      setErrorBanner('First name is required.');
      return;
    }
    const fullName = `${givenName} ${contactFamilyName.trim()}`.trim();
    const isEdit = Boolean(editingContact);
    setConfirmation({
      title: isEdit ? 'Update Google Contact?' : 'Create Google Contact?',
      description: isEdit
        ? `Save changes to "${editingContact?.displayName}" in Google Contacts?`
        : `Add "${fullName}" to your Google Contacts?`,
      confirmLabel: isEdit ? 'Save Changes' : 'Add Contact',
      onConfirm: async () => {
        if (editingContact) {
          await updateContact(accessToken, editingContact, {
            givenName,
            familyName: contactFamilyName,
            email: contactEmail,
            phone: contactPhone,
            organization: contactOrg,
          });
          setStatusBanner(`Updated contact "${fullName}".`);
          await recordAndRefreshActivity({
            service: 'contacts',
            action: 'Contact Updated',
            summary: `Updated "${fullName}"`,
          });
        } else {
          await createContact(accessToken, {
            givenName,
            familyName: contactFamilyName,
            email: contactEmail,
            phone: contactPhone,
            organization: contactOrg,
          });
          setStatusBanner(`Added contact "${fullName}".`);
          await recordAndRefreshActivity({
            service: 'contacts',
            action: 'Contact Created',
            summary: `Added "${fullName}"`,
          });
        }
        setContactFormOpen(false);
        setEditingContact(null);
        await loadContacts(accessToken);
      },
    });
  };

  const handleDeleteContact = (contact: GoogleContactItem) => {
    if (!accessToken) return;
    setConfirmation({
      title: 'Delete Google Contact?',
      description: `Permanently delete "${contact.displayName}" from Google Contacts? This cannot be undone.`,
      confirmLabel: 'Delete Contact',
      destructive: true,
      onConfirm: async () => {
        await deleteContact(accessToken, contact.resourceName);
        setStatusBanner(`Deleted contact "${contact.displayName}".`);
        await recordAndRefreshActivity({
          service: 'contacts',
          action: 'Contact Deleted',
          summary: `Deleted "${contact.displayName}"`,
        });
        await loadContacts(accessToken);
      },
    });
  };

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q)
    );
  }, [contacts, contactSearch]);

  if (isCheckingAuth) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
        <span>Checking Google Workspace connection…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-blue-700">
            Google Workspace · Live Integration
          </p>
          <h2 className="font-display text-xl font-bold text-slate-900 mt-0.5">
            Gmail, Google Tasks &amp; Contacts
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Read and send messages, manage follow-up tasks, and sync owner or student contacts directly from your Google account.
          </p>
        </div>

        {accessToken && (
          <div className="flex items-center gap-2 shrink-0">
            {connectedEmail && (
              <span className="text-xs font-medium text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg">
                {connectedEmail}
              </span>
            )}
            <button
              type="button"
              onClick={handleDisconnect}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Disconnect
            </button>
          </div>
        )}
      </div>

      {statusBanner && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {statusBanner}
          </span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-emerald-700 hover:text-emerald-900"
            aria-label="Dismiss message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-900 rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            {errorBanner}
          </span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-red-700 hover:text-red-900"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Signed-out / Disconnected Connect Screen (no fake data) */}
      {!accessToken ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 text-center space-y-6">
          <div className="flex items-center justify-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-100 flex items-center justify-center">
              <Mail className="w-6 h-6 text-red-600" />
            </div>
            <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center">
              <CheckSquare className="w-6 h-6 text-blue-600" />
            </div>
            <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center">
              <Users className="w-6 h-6 text-emerald-600" />
            </div>
          </div>

          <div className="max-w-lg mx-auto space-y-2">
            <h3 className="font-display text-lg font-bold text-slate-900">
              Connect Your Google Account
            </h3>
            <p className="text-sm text-slate-600">
              With your permission, INZO connects directly to <strong>Gmail</strong>,{' '}
              <strong>Google Tasks</strong>, and <strong>Google Contacts</strong> so you can view real emails, track action items, and manage contacts. Every email sent, update, or deletion requires your confirmation first.
            </p>
          </div>

          {authNotice && (
            <div className="max-w-md mx-auto bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-4 py-2.5 text-xs">
              {authNotice}
            </div>
          )}

          <div className="flex justify-center">
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => void handleConnect()}
              className="inline-flex items-center gap-3 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-800 font-medium text-sm border border-slate-300 rounded-lg px-5 py-2.5 shadow-sm transition-colors disabled:opacity-60"
            >
              {isConnecting ? (
                <Loader2 className="w-5 h-5 animate-spin text-slate-600" />
              ) : (
                <GoogleMarkIcon />
              )}
              <span>{isConnecting ? 'Connecting…' : 'Sign in with Google'}</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            Access tokens stay in memory for this browser tab only and are cleared when you disconnect or sign out.
          </p>
        </div>
      ) : (
        <>
          {/* Tab switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              {[
                { id: 'gmail' as const, label: 'Gmail', icon: Mail },
                { id: 'tasks' as const, label: 'Google Tasks', icon: CheckSquare },
                { id: 'contacts' as const, label: 'Contacts', icon: Users },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                if (activeTab === 'gmail') void loadGmail(accessToken, gmailQuery);
                else if (activeTab === 'tasks') void loadTaskListsAndTasks(accessToken, selectedListId);
                else void loadContacts(accessToken);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          {/* GMAIL TAB */}
          {activeTab === 'gmail' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadGmail(accessToken, gmailQuery);
                  }}
                  className="flex items-center gap-2 flex-1 max-w-md"
                >
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={gmailQuery}
                      onChange={(e) => setGmailQuery(e.target.value)}
                      placeholder="Search inbox (e.g. from:hostel or receipt)…"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    Search
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Compose Email</span>
                </button>
              </div>

              {gmailLoading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-14 rounded-xl bg-slate-100 animate-pulse"
                    />
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-xl space-y-1">
                  <Mail className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">No emails found</p>
                  <p className="text-xs text-slate-500">
                    Your inbox has no messages matching this query.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {messages.map((msg) => {
                      const active = selectedMessage?.id === msg.id;
                      return (
                        <div
                          key={msg.id}
                          className={`p-3.5 flex items-start justify-between gap-2 transition-colors ${
                            active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleOpenMessage(msg)}
                            className="text-left flex-1 min-w-0 space-y-0.5"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-sm truncate ${
                                  msg.unread
                                    ? 'font-bold text-slate-900'
                                    : 'font-medium text-slate-800'
                                }`}
                              >
                                {msg.subject}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 truncate">{msg.from}</p>
                            <p className="text-xs text-slate-500 truncate">{msg.snippet}</p>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTrashMessage(msg)}
                            title="Move to Trash"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="border border-slate-200 rounded-xl p-4 min-h-[240px] bg-slate-50/50">
                    {messageDetailLoading ? (
                      <div className="space-y-3">
                        <div className="h-5 w-2/3 bg-slate-200 rounded animate-pulse" />
                        <div className="h-4 w-1/2 bg-slate-200 rounded animate-pulse" />
                        <div className="h-28 w-full bg-slate-200 rounded animate-pulse" />
                      </div>
                    ) : selectedMessage ? (
                      <div className="space-y-3">
                        <div className="border-b border-slate-200 pb-3 space-y-1">
                          <h3 className="text-sm font-bold text-slate-900">
                            {selectedMessage.subject}
                          </h3>
                          <p className="text-xs text-slate-600">
                            <strong>From:</strong> {selectedMessage.from}
                          </p>
                          {selectedMessage.to && (
                            <p className="text-xs text-slate-600">
                              <strong>To:</strong> {selectedMessage.to}
                            </p>
                          )}
                          {selectedMessage.date && (
                            <p className="text-[11px] text-slate-500">{selectedMessage.date}</p>
                          )}
                        </div>
                        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-800 max-h-96 overflow-y-auto">
                          {selectedMessage.bodyText || '(Empty message body)'}
                        </pre>
                      </div>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-500 py-10">
                        Select an email on the left to read its contents.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* GOOGLE TASKS TAB */}
          {activeTab === 'tasks' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label htmlFor="task-list-select" className="text-xs font-semibold text-slate-600">
                    Task List:
                  </label>
                  <select
                    id="task-list-select"
                    value={selectedListId}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSelectedListId(next);
                      void loadTasksForList(accessToken, next);
                    }}
                    className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white"
                  >
                    {taskLists.map((list) => (
                      <option key={list.id} value={list.id}>
                        {list.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <form
                onSubmit={handleAddTaskSubmit}
                className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4"
              >
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="New task title…"
                  className="md:col-span-4 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <input
                  type="text"
                  value={newTaskNotes}
                  onChange={(e) => setNewTaskNotes(e.target.value)}
                  placeholder="Optional notes…"
                  className="md:col-span-4 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <input
                  type="date"
                  value={newTaskDue}
                  onChange={(e) => setNewTaskDue(e.target.value)}
                  className="md:col-span-2 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="submit"
                  disabled={!selectedListId}
                  className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Task</span>
                </button>
              </form>

              {tasksLoading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-12 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : tasks.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-xl space-y-1">
                  <CheckSquare className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">No tasks in this list</p>
                  <p className="text-xs text-slate-500">
                    Add a task above to sync it to your Google Tasks.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {tasks.map((task) => {
                    const completed = task.status === 'completed';
                    return (
                      <div
                        key={task.id}
                        className="p-3.5 flex items-start justify-between gap-3 hover:bg-slate-50"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleTask(task)}
                          className="flex items-start gap-3 text-left flex-1 min-w-0"
                        >
                          {completed ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <Circle className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-medium ${
                                completed ? 'line-through text-slate-400' : 'text-slate-900'
                              }`}
                            >
                              {task.title}
                            </p>
                            {task.notes && (
                              <p className="text-xs text-slate-500 mt-0.5 break-words">
                                {task.notes}
                              </p>
                            )}
                            {task.due && (
                              <p className="text-[11px] text-blue-700 font-medium mt-0.5">
                                Due {task.due.slice(0, 10)}
                              </p>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(task)}
                          title="Delete task"
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* CONTACTS TAB */}
          {activeTab === 'contacts' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Filter contacts by name, email, phone, or organization…"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={openNewContactForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Contact</span>
                </button>
              </div>

              {contactsLoading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : filteredContacts.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-xl space-y-1">
                  <Users className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">No contacts found</p>
                  <p className="text-xs text-slate-500">
                    {contacts.length === 0
                      ? 'Your Google Contacts list is empty.'
                      : 'No contacts match your search filter.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredContacts.map((contact) => (
                    <div
                      key={contact.resourceName}
                      className="border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {contact.displayName}
                        </p>
                        {contact.email && (
                          <p className="text-xs text-slate-600 truncate">{contact.email}</p>
                        )}
                        {contact.phone && (
                          <p className="text-xs text-slate-600 truncate">{contact.phone}</p>
                        )}
                        {contact.organization && (
                          <p className="text-[11px] text-slate-500 inline-flex items-center gap-1 truncate">
                            <Building2 className="w-3 h-3 shrink-0" />
                            <span>{contact.organization}</span>
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditContactForm(contact)}
                          title="Edit contact"
                          className="p-1.5 text-slate-400 hover:text-blue-700 rounded-lg hover:bg-blue-50"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteContact(contact)}
                          title="Delete contact"
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Recent Saved Activity (backed by PostgreSQL) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">Recent Workspace Activity</h3>
          </div>
          <button
            type="button"
            onClick={() => void loadActivity()}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            Refresh
          </button>
        </div>

        {activityLoading ? (
          <div className="space-y-2">
            <div className="h-9 bg-slate-100 rounded-lg animate-pulse" />
            <div className="h-9 bg-slate-100 rounded-lg animate-pulse" />
          </div>
        ) : activityLogs.length === 0 ? (
          <p className="text-xs text-slate-500">
            No Workspace actions recorded yet. Actions you confirm in Gmail, Tasks, or Contacts will appear here.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {activityLogs.map((log) => (
              <div
                key={log.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="uppercase text-[10px] font-bold tracking-wide px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                    {log.service}
                  </span>
                  <span className="font-semibold text-slate-800 shrink-0">{log.action}:</span>
                  <span className="text-slate-600 truncate">{log.summary}</span>
                </div>
                {log.createdAt && (
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compose Email Modal */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleComposeSubmit}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">Compose Email</h3>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close compose dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">To</label>
                <input
                  type="email"
                  required
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="recipient@example.com"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Booking update, follow-up, etc."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Message</label>
                <textarea
                  rows={6}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Write your message…"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Review &amp; Send
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Contact Modal */}
      {contactFormOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveContactSubmit}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editingContact ? 'Edit Contact' : 'Add Contact'}
              </h3>
              <button
                type="button"
                onClick={() => setContactFormOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close contact dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  First Name *
                </label>
                <input
                  type="text"
                  required
                  value={contactGivenName}
                  onChange={(e) => setContactGivenName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Last Name
                </label>
                <input
                  type="text"
                  value={contactFamilyName}
                  onChange={(e) => setContactFamilyName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Organization / Hostel
              </label>
              <input
                type="text"
                value={contactOrg}
                onChange={(e) => setContactOrg(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setContactFormOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Review &amp; Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory Explicit Confirmation Dialog for Mutating / Destructive Actions */}
      {confirmation && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmation.destructive
                    ? 'bg-red-50 text-red-600'
                    : 'bg-blue-50 text-blue-700'
                }`}
              >
                {confirmation.destructive ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <Square className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-slate-900">
                  {confirmation.title}
                </h3>
                <p className="text-sm text-slate-600">{confirmation.description}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmation(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => void runConfirmed()}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 ${
                  confirmation.destructive
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{confirmation.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
