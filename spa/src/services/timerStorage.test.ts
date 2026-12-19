import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    loadStoredTimerSession,
    persistTimerSession,
    clearStoredTimerSession,
    loadStoredTimerPreferences,
    persistTimerPreferences,
    acquireTimerSession,
    isValidTimerSession,
    getTimerStorageKeys,
    readStoredTimerSession,
    mutateStoredTimerSession,
    TIMER_PREFS_STORAGE_KEY,
    TIMER_SESSION_STORAGE_KEY,
    LEGACY_TIMER_OWNER_TAB_ID,
    getCurrentTimerTabId,
    TIMER_TAB_ID_STORAGE_KEY
} from './timerStorage';
import type { TimerSession } from '../types/timer';
import { calculateTimerElapsed, evaluateTimerTick, extendTimerSession, TIMER_SESSION_VERSION } from '../domain/timer/timerDomain';

describe('Timer Storage & Persistence', () => {
    const baseTime = 1700000000000;
    const scope = { userId: 5, instanceKey: 'https://redmine.example.test/redmine' };

    beforeEach(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
        vi.restoreAllMocks();
    });

    afterEach(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
    });

    const createSampleSession = (overrides?: Partial<TimerSession>): TimerSession => ({
        version: TIMER_SESSION_VERSION,
        sessionId: 'session-123',
        revision: 1,
        issueId: 101,
        subject: 'Backend Test',
        autoStop: false,
        state: 'running',
        deadlineAt: baseTime + 30 * 60 * 1000,
        segments: [{ startedAt: baseTime }],
        createdAt: baseTime,
        updatedAt: baseTime,
        userId: 5,
        ...overrides
    });

    it('persists and loads a valid timer session', () => {
        const session = createSampleSession();
        persistTimerSession(session, scope);

        const loaded = loadStoredTimerSession(scope, baseTime + 1000);
        expect(loaded).toEqual(session);
    });

    it('clears stored timer session', () => {
        const session = createSampleSession();
        persistTimerSession(session, scope);
        expect(window.localStorage.getItem(getTimerStorageKeys(scope).session)).not.toBeNull();

        clearStoredTimerSession(scope);
        expect(window.localStorage.getItem(getTimerStorageKeys(scope).session)).toBeNull();
        expect(loadStoredTimerSession(scope)).toBeNull();
    });

    it('distinguishes an absent session from invalid stored data', () => {
        expect(readStoredTimerSession(scope)).toEqual({ outcome: 'absent', session: null });

        window.localStorage.setItem(getTimerStorageKeys(scope).session, '{invalid-json:');
        expect(readStoredTimerSession(scope)).toEqual({ outcome: 'storage_error', session: null });
        expect(loadStoredTimerSession(scope)).toBeNull();
    });

    it.each([
        ['malformed JSON', '{invalid-json:'],
        ['unsupported version', JSON.stringify({ ...createSampleSession(), version: 99 })],
        ['unknown recording phase', JSON.stringify({
            ...createSampleSession({ state: 'stopped_pending_record' }),
            recordingAttempt: { id: 'attempt', ownerTabId: 'tab-123', openedAt: baseTime, phase: 'invalid' }
        })]
    ])('does not let %s be treated as an absent session', async (_name, raw) => {
        const updater = vi.fn(() => createSampleSession({ sessionId: 'replacement' }));
        const key = getTimerStorageKeys(scope).session;
        window.localStorage.setItem(key, raw);

        expect(readStoredTimerSession(scope).outcome).toBe('storage_error');
        const result = await mutateStoredTimerSession(updater, scope, baseTime + 1);

        expect(result).toEqual({ applied: false, session: null, reason: 'storage_error' });
        expect(updater).not.toHaveBeenCalled();
        expect(window.localStorage.getItem(key)).toBe(raw);
    });

    it('validates schema correctly and rejects corrupt/partial data', () => {
        expect(isValidTimerSession(null)).toBe(false);
        expect(isValidTimerSession({})).toBe(false);
        expect(isValidTimerSession({ version: 2 })).toBe(false); // legacy version is migrated only when loaded
        expect(isValidTimerSession({ ...createSampleSession(), sessionId: '' })).toBe(false);
        expect(isValidTimerSession({ ...createSampleSession(), revision: 0 })).toBe(false);
        expect(isValidTimerSession({ ...createSampleSession(), revision: 1.5 })).toBe(false);
        expect(isValidTimerSession({ ...createSampleSession(), state: 'unknown' })).toBe(false);
        expect(isValidTimerSession({ ...createSampleSession(), segments: [] })).toBe(false);
        expect(isValidTimerSession({ ...createSampleSession(), segments: [{ startedAt: -5 }] })).toBe(false);
        expect(isValidTimerSession(createSampleSession())).toBe(true);
    });

    it('allows every shared recording phase only while work is pending recording', () => {
        for (const phase of ['editing', 'submitting', 'confirmed', 'unknown'] as const) {
            const recordingAttempt = {
                id: `attempt-${phase}`,
                ownerTabId: 'tab-123',
                openedAt: baseTime,
                phase
            };
            expect(isValidTimerSession(createSampleSession({ state: 'stopped_pending_record', recordingAttempt }))).toBe(true);
            expect(isValidTimerSession(createSampleSession({ state: 'expired', recordingAttempt }))).toBe(false);
        }
    });

    it('loads and migrates a Kanban-compatible confirmed session without changing its phase', () => {
        const confirmed = createSampleSession({
            state: 'stopped_pending_record',
            recordingAttempt: {
                id: 'confirmed-attempt',
                ownerTabId: 'kanban-tab',
                openedAt: baseTime,
                phase: 'confirmed'
            }
        });
        window.localStorage.setItem(getTimerStorageKeys(scope).session, JSON.stringify(confirmed));

        const readResult = readStoredTimerSession(scope);
        expect(readResult.outcome).toBe('found');
        expect(readResult.session?.recordingAttempt?.phase).toBe('confirmed');
        expect(loadStoredTimerSession(scope)?.recordingAttempt?.phase).toBe('confirmed');
    });

    it.each([undefined, null, '', 'abc', 0, -1, 'NaN', Infinity])('rejects invalid issueId %s', (issueId) => {
        expect(isValidTimerSession(createSampleSession({ issueId: issueId as never }))).toBe(false);
    });

    it('does not restore session if userId belongs to a different user', () => {
        const session = createSampleSession({ userId: 42 });
        persistTimerSession(session, scope);

        const loaded = loadStoredTimerSession({ ...scope, userId: 99 }, baseTime + 1000);
        expect(loaded).toBeNull();
    });

    it('keeps a running session unchanged during pure storage read', () => {
        const session = createSampleSession({
            autoStop: false,
            state: 'running',
            deadlineAt: baseTime + 30 * 60 * 1000
        });
        persistTimerSession(session, scope);

        // Reload 35 minutes later
        const loaded = loadStoredTimerSession(scope, baseTime + 35 * 60 * 1000);
        expect(loaded).not.toBeNull();
        expect(loaded?.state).toBe('running');
        expect(loaded?.segments[0].stoppedAt).toBeUndefined(); // Remains open
    });

    it('keeps an auto-stop session unchanged during pure storage read', () => {
        const deadline = baseTime + 30 * 60 * 1000;
        const session = createSampleSession({
            autoStop: true,
            state: 'running',
            deadlineAt: deadline
        });
        persistTimerSession(session, scope);

        // Reload 60 minutes later
        const loaded = loadStoredTimerSession(scope, baseTime + 60 * 60 * 1000);
        expect(loaded).not.toBeNull();
        expect(loaded?.state).toBe('running');
        expect(loaded?.segments[0].stoppedAt).toBeUndefined();
    });

    it('removes a legacy running recording attempt without deleting measured work', () => {
        const legacy = {
            ...createSampleSession(),
            version: 2,
            recordingAttemptId: 'legacy-attempt'
        };
        window.localStorage.setItem(getTimerStorageKeys(scope).session, JSON.stringify(legacy));

        const loaded = loadStoredTimerSession(scope);

        expect(loaded?.version).toBe(TIMER_SESSION_VERSION);
        expect(loaded?.recordingAttempt).toBeUndefined();
        expect(loaded?.state).toBe('running');
        expect(loaded?.segments).toEqual(legacy.segments);
    });

    it.each(['running', 'expired'] as const)('rejects a current-schema %s recording attempt instead of deleting its reservation', (state) => {
        const session = createSampleSession({
            state,
            recordingAttempt: {
                id: `${state}-attempt`,
                ownerTabId: 'tab-123',
                openedAt: baseTime,
                phase: 'submitting'
            }
        });
        window.localStorage.setItem(getTimerStorageKeys(scope).session, JSON.stringify(session));

        const loaded = loadStoredTimerSession(scope);

        expect(loaded).toBeNull();
        expect(readStoredTimerSession(scope).outcome).toBe('storage_error');
        expect(window.localStorage.getItem(getTimerStorageKeys(scope).session)).toBe(JSON.stringify(session));
    });

    it('migrates a version 3 recording attempt without an owner to the legacy owner', () => {
        const version3 = {
            ...createSampleSession(),
            version: 3,
            state: 'stopped_pending_record' as const,
            recordingAttempt: {
                id: 'version-3-attempt',
                openedAt: baseTime,
                phase: 'editing' as const
            }
        };
        window.localStorage.setItem(getTimerStorageKeys(scope).session, JSON.stringify(version3));

        const loaded = loadStoredTimerSession(scope);

        expect(loaded?.version).toBe(TIMER_SESSION_VERSION);
        expect(loaded?.recordingAttempt?.ownerTabId).toBe(LEGACY_TIMER_OWNER_TAB_ID);
        expect(loaded?.recordingAttempt?.phase).toBe('editing');
    });

    it('keeps a stable tab id in session storage', () => {
        const first = getCurrentTimerTabId();
        expect(window.sessionStorage.getItem(TIMER_TAB_ID_STORAGE_KEY)).toBe(first);
        expect(getCurrentTimerTabId()).toBe(first);

        window.sessionStorage.clear();
        expect(getCurrentTimerTabId()).not.toBe(first);
    });

    it('rejects a current-schema recording attempt without an owner', () => {
        expect(isValidTimerSession({
            ...createSampleSession(),
            recordingAttempt: { id: 'attempt', openedAt: baseTime, phase: 'editing' }
        })).toBe(false);
    });

    it('persists and loads timer preferences independently', () => {
        expect(loadStoredTimerPreferences(scope)).toEqual({ autoStop: false });

        persistTimerPreferences({ autoStop: true }, scope);
        expect(loadStoredTimerPreferences(scope)).toEqual({ autoStop: true });

        // Invalid JSON fallback
        window.localStorage.setItem(getTimerStorageKeys(scope).preferences, 'invalid');
        expect(loadStoredTimerPreferences(scope)).toEqual({ autoStop: false });
    });

    it('acquireTimerSession prevents conflicting start and resolves tie-breaks deterministically', async () => {
        const sessionA = createSampleSession({ sessionId: 'session-A', createdAt: baseTime });
        const resultA = await acquireTimerSession(sessionA, scope);
        expect(resultA.acquired).toBe(true);

        const sessionB = createSampleSession({ sessionId: 'session-B', issueId: 202, createdAt: baseTime + 1000 });
        const resultB = await acquireTimerSession(sessionB, scope);
        expect(resultB.acquired).toBe(false);
        expect(resultB.conflictSession?.sessionId).toBe('session-A');
    });

    it('does not overwrite an unsupported stored session when acquiring a new timer', async () => {
        const key = getTimerStorageKeys(scope).session;
        const unsupported = JSON.stringify({ ...createSampleSession(), version: 99 });
        window.localStorage.setItem(key, unsupported);

        const result = await acquireTimerSession(createSampleSession({ sessionId: 'new-session' }), scope);

        expect(result.acquired).toBe(false);
        expect(window.localStorage.getItem(key)).toBe(unsupported);
    });

    it('does not overwrite an existing confirmed session when acquiring a new timer', async () => {
        const confirmed = createSampleSession({
            state: 'stopped_pending_record',
            recordingAttempt: {
                id: 'confirmed-attempt',
                ownerTabId: 'kanban-tab',
                openedAt: baseTime,
                phase: 'confirmed'
            }
        });
        persistTimerSession(confirmed, scope);

        const result = await acquireTimerSession(createSampleSession({ sessionId: 'new-session' }), scope);

        expect(result.acquired).toBe(false);
        expect(result.conflictSession?.recordingAttempt?.phase).toBe('confirmed');
        expect(loadStoredTimerSession(scope)?.recordingAttempt?.phase).toBe('confirmed');
    });

    it('does not replace a confirmed session even when a retry uses the same session id', async () => {
        const confirmed = createSampleSession({
            sessionId: 'shared-session',
            state: 'stopped_pending_record',
            recordingAttempt: {
                id: 'confirmed-attempt',
                ownerTabId: 'kanban-tab',
                openedAt: baseTime,
                phase: 'confirmed'
            }
        });
        persistTimerSession(confirmed, scope);
        const replacement = createSampleSession({ sessionId: confirmed.sessionId, state: 'running', revision: 1 });

        const result = await acquireTimerSession(replacement, scope);

        expect(result.acquired).toBe(false);
        expect(loadStoredTimerSession(scope)).toEqual(confirmed);
    });

    it('separates session and preference keys by Redmine instance and user', () => {
        const userA = getTimerStorageKeys({ instanceKey: 'https://redmine.example/a', userId: 1 });
        const userB = getTimerStorageKeys({ instanceKey: 'https://redmine.example/a', userId: 2 });
        const instanceB = getTimerStorageKeys({ instanceKey: 'https://redmine.example/b', userId: 1 });

        expect(userA.session).not.toBe(userB.session);
        expect(userA.preferences).not.toBe(userB.preferences);
        expect(userA.session).not.toBe(instanceB.session);
        expect(userA.preferences).not.toBe(instanceB.preferences);
        expect(userA.session).not.toBe(TIMER_SESSION_STORAGE_KEY);
        expect(userA.preferences).not.toBe(TIMER_PREFS_STORAGE_KEY);
    });

    it('does not claim or delete legacy unscoped timer data', () => {
        const legacy = JSON.stringify(createSampleSession());
        window.localStorage.setItem(TIMER_SESSION_STORAGE_KEY, legacy);
        window.localStorage.setItem(TIMER_PREFS_STORAGE_KEY, JSON.stringify({ autoStop: true }));

        expect(loadStoredTimerSession(scope)).toBeNull();
        expect(loadStoredTimerPreferences(scope)).toEqual({ autoStop: false });
        expect(window.localStorage.getItem(TIMER_SESSION_STORAGE_KEY)).toBe(legacy);
        expect(window.localStorage.getItem(TIMER_PREFS_STORAGE_KEY)).toBe(JSON.stringify({ autoStop: true }));
    });

    it('applies stale-tab operations to the latest canonical revision', async () => {
        const original = createSampleSession();
        persistTimerSession(original, scope);
        const oldDeadline = original.deadlineAt!;

        const extension = await mutateStoredTimerSession(
            canonical => extendTimerSession(canonical!, 15, baseTime + 20 * 60 * 1000),
            scope,
            baseTime + 20 * 60 * 1000
        );
        expect(extension.session?.revision).toBe(2);
        expect(extension.session?.deadlineAt).toBe(oldDeadline + 15 * 60 * 1000);

        const staleTick = await mutateStoredTimerSession(canonical => {
            const tick = evaluateTimerTick(canonical!, oldDeadline);
            return tick.stateChanged ? tick.session : undefined;
        }, scope, oldDeadline);

        expect(staleTick.applied).toBe(false);
        expect(staleTick.session?.revision).toBe(2);
        expect(staleTick.session?.deadlineAt).toBe(oldDeadline + 15 * 60 * 1000);
    });

    it('writes the canonical session body once for one successful mutation', async () => {
        const original = createSampleSession();
        persistTimerSession(original, scope);
        const sessionKey = getTimerStorageKeys(scope).session;
        const storageProto = Object.getPrototypeOf(window.localStorage) as Partial<Storage> | null;
        const storageTarget = storageProto && typeof storageProto.setItem === 'function'
            ? (storageProto as Storage)
            : window.localStorage;
        const setItem = vi.spyOn(storageTarget, 'setItem');
        try {
            await mutateStoredTimerSession(
                canonical => extendTimerSession(canonical!, 15, baseTime + 20 * 60 * 1000),
                scope,
                baseTime + 20 * 60 * 1000
            );

            expect(setItem.mock.calls.filter(([key]) => key === sessionKey)).toHaveLength(1);
        } finally {
            setItem.mockRestore();
        }
    });

    it('claims a deadline notification only once across competing mutations', async () => {
        const deadline = baseTime + 30 * 60 * 1000;
        persistTimerSession(createSampleSession({ deadlineAt: deadline }), scope);
        let notificationClaims = 0;
        const tick = () => mutateStoredTimerSession(canonical => {
            const result = evaluateTimerTick(canonical!, deadline);
            if (!result.stateChanged) return undefined;
            if (result.shouldNotify) notificationClaims += 1;
            return result.session;
        }, scope, deadline);

        await tick();
        await tick();

        expect(notificationClaims).toBe(1);
        expect(loadStoredTimerSession(scope, deadline)?.notifiedDeadlineAt).toBe(deadline);
    });

    it.each([1, 16, 64, 256])('serializes, restores, and calculates duration for %i segments', (segmentCount) => {
        const segments = Array.from({ length: segmentCount }, (_, index) => ({
            startedAt: baseTime + index * 120_000,
            stoppedAt: baseTime + index * 120_000 + 60_000
        }));
        const session = createSampleSession({ state: 'stopped_pending_record', segments, deadlineAt: undefined });
        const serialized = JSON.stringify(session);

        persistTimerSession(session, scope);

        expect(calculateTimerElapsed(session)).toBe(segmentCount * 60_000);
        const expected = { ...session };
        delete expected.deadlineAt;
        expect(loadStoredTimerSession(scope)).toEqual(expected);
        expect(isValidTimerSession(JSON.parse(serialized))).toBe(true);
        if (segmentCount === 256) {
            expect(new TextEncoder().encode(serialized).byteLength).toBeLessThan(64 * 1024);
        }
    });
});
