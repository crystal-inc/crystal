import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isWorkspaceLocationAllowed,
  selectRecentWorkspaces,
  sortRecentWorkspaces,
  workspaceVisitKey,
  type Project,
  type ProjectId,
  type RecentWorkspaceQuery,
  type TeamId,
  type UserId,
  type Workspace,
  type WorkspaceId,
  type WorkspaceSummary,
  type WorkspaceVisit,
} from '../../src/catalog';

const asTeamId = (value: string) => value as TeamId;
const asProjectId = (value: string) => value as ProjectId;
const asWorkspaceId = (value: string) => value as WorkspaceId;
const asUserId = (value: string) => value as UserId;

const boundedString = fc.string({ maxLength: 24 });
const timestamp = fc.integer({ min: 0, max: 2_000_000_000 });

const projectFor = (
  id: ProjectId,
  teamId: TeamId,
  trashedAt: number | null = null,
): Project => ({
  id,
  teamId,
  name: '',
  sortKey: '',
  createdBy: asUserId('creator'),
  updatedBy: asUserId('updater'),
  createdAt: 0,
  updatedAt: 0,
  trashedAt,
});

const summaryArbitrary: fc.Arbitrary<WorkspaceSummary> = fc
  .record({
    id: fc.uuid(),
    name: boundedString,
    teamId: fc.uuid(),
    ownerId: fc.uuid(),
    sortKey: fc.integer({ min: 0, max: 5 }).map(String),
    thumbnail: fc.option(boundedString, { nil: null }),
    createdBy: fc.uuid(),
    updatedBy: fc.uuid(),
    createdAt: timestamp,
    updatedAt: timestamp,
    trashedAt: fc.option(timestamp, { nil: null }),
    lastOpenedAt: fc.option(fc.integer({ min: 0, max: 8 }), { nil: null }),
  })
  .map(
    (value): WorkspaceSummary => ({
      id: asWorkspaceId(value.id),
      name: value.name,
      location: {
        kind: 'draft',
        teamId: asTeamId(value.teamId),
        ownerId: asUserId(value.ownerId),
      },
      sortKey: value.sortKey,
      thumbnail: value.thumbnail,
      createdBy: asUserId(value.createdBy),
      updatedBy: asUserId(value.updatedBy),
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      trashedAt: value.trashedAt,
      lastOpenedAt: value.lastOpenedAt,
    }),
  );

interface RecentSelectionCase {
  workspaces: Workspace[];
  visits: WorkspaceVisit[];
  query: RecentWorkspaceQuery;
}

const recentSelectionCaseArbitrary: fc.Arbitrary<RecentSelectionCase> = fc
  .uniqueArray(
    fc.record({
      id: fc.uuid(),
      name: boundedString,
      sortKeySeed: fc.integer({ min: 0, max: 4 }),
      locationIsProject: fc.boolean(),
      trashed: fc.boolean(),
      visitMode: fc.constantFrom('none', 'current', 'other', 'both'),
      currentVisitAt: fc.integer({ min: 0, max: 5 }),
      otherVisitAt: fc.integer({ min: 0, max: 5 }),
    }),
    {
      minLength: 5,
      maxLength: 24,
      selector: (seed) => seed.id,
    },
  )
  .chain((seeds) =>
    fc
      .record({
        currentUserSeed: fc.uuid(),
        otherUserSeed: fc.uuid(),
        teamSeed: fc.uuid(),
        otherTeamSeed: fc.uuid(),
        tiedVisitAt: fc.integer({ min: 0, max: 5 }),
      })
      .map(
        ({
          currentUserSeed,
          otherUserSeed,
          teamSeed,
          otherTeamSeed,
          tiedVisitAt,
        }): RecentSelectionCase => {
          const currentUserId = asUserId(`current:${currentUserSeed}`);
          const otherUserId = asUserId(`other:${otherUserSeed}`);
          const teamId = asTeamId(teamSeed);
          const otherTeamId = asTeamId(`other:${otherTeamSeed}`);
          const workspaces: Workspace[] = [];
          const visits: WorkspaceVisit[] = [];

          for (const [index, seed] of seeds.entries()) {
            const id = asWorkspaceId(seed.id);
            const workspaceTeamId = index === 4 ? otherTeamId : teamId;
            const locationIsProject =
              index === 0 ? false : index === 1 ? true : seed.locationIsProject;
            const location = locationIsProject
              ? {
                  kind: 'project' as const,
                  teamId: workspaceTeamId,
                  projectId: asProjectId(`project:${seed.id}`),
                }
              : {
                  kind: 'draft' as const,
                  teamId: workspaceTeamId,
                  ownerId: currentUserId,
                };
            workspaces.push({
              id,
              name: seed.name,
              location,
              sortKey:
                index === 0
                  ? 'tie-b'
                  : index === 1 || index === 2
                    ? 'tie-a'
                    : String(seed.sortKeySeed),
              thumbnail: null,
              createdBy: currentUserId,
              updatedBy: currentUserId,
              createdAt: 0,
              updatedAt: 0,
              trashedAt:
                index < 2 ? null : index === 2 || seed.trashed ? 1 : null,
            });

            const visitMode =
              index === 0 || index === 1 || index === 2 || index === 4
                ? 'both'
                : index === 3
                  ? 'other'
                  : seed.visitMode;
            if (visitMode === 'current' || visitMode === 'both') {
              visits.push({
                workspaceId: id,
                userId: currentUserId,
                lastOpenedAt:
                  index === 0 || index === 1
                    ? tiedVisitAt
                    : seed.currentVisitAt,
              });
            }
            if (visitMode === 'other' || visitMode === 'both') {
              visits.push({
                workspaceId: id,
                userId: otherUserId,
                lastOpenedAt: seed.otherVisitAt,
              });
            }
          }

          return {
            workspaces,
            visits,
            query: { kind: 'recent', teamId, userId: currentUserId },
          };
        },
      ),
  );

describe('WorkspaceCatalog pure invariants', () => {
  it('never accepts a Project location whose Team differs from the Project Team', () => {
    fc.assert(
      fc.property(
        fc.tuple(fc.integer(), fc.integer(), fc.uuid()),
        ([leftSeed, rightSeed, rawProjectId]) => {
          const locationTeamId = asTeamId(`location-${leftSeed}`);
          const projectTeamId = asTeamId(`project-${rightSeed}`);
          const id = asProjectId(rawProjectId);
          const location = {
            kind: 'project' as const,
            teamId: locationTeamId,
            projectId: id,
          };
          const project = projectFor(id, projectTeamId);

          expect(isWorkspaceLocationAllowed(location, project)).toBe(false);
        },
      ),
      { numRuns: 250 },
    );
  });

  it('accepts a live Project only when both canonical Project and Team IDs match', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), (rawTeamId, rawProjectId) => {
        const teamId = asTeamId(rawTeamId);
        const id = asProjectId(rawProjectId);
        const location = { kind: 'project' as const, teamId, projectId: id };

        expect(
          isWorkspaceLocationAllowed(location, projectFor(id, teamId)),
        ).toBe(true);
        expect(
          isWorkspaceLocationAllowed(
            location,
            projectFor(asProjectId(`${rawProjectId}-other`), teamId),
          ),
        ).toBe(false);
        expect(
          isWorkspaceLocationAllowed(location, projectFor(id, teamId, 1)),
        ).toBe(false);
        expect(isWorkspaceLocationAllowed(location, undefined)).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it('always accepts a structurally valid Draft location without a Project lookup', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), (rawTeamId, rawUserId) => {
        expect(
          isWorkspaceLocationAllowed(
            {
              kind: 'draft',
              teamId: asTeamId(rawTeamId),
              ownerId: asUserId(rawUserId),
            },
            undefined,
          ),
        ).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('sorts Recent descending by visit, then sortKey and canonical ID, preserving membership', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(summaryArbitrary, {
          selector: (item) => item.id,
          maxLength: 80,
        }),
        (items) => {
          const sorted = sortRecentWorkspaces(items);

          expect(sorted).toHaveLength(items.length);
          expect(new Set(sorted)).toEqual(new Set(items));
          expect(sortRecentWorkspaces(sorted)).toEqual(sorted);
          for (let index = 1; index < sorted.length; index += 1) {
            const previous = sorted[index - 1]!;
            const current = sorted[index]!;
            const previousVisit =
              previous.lastOpenedAt ?? Number.NEGATIVE_INFINITY;
            const currentVisit =
              current.lastOpenedAt ?? Number.NEGATIVE_INFINITY;
            expect(previousVisit).toBeGreaterThanOrEqual(currentVisit);
            if (previousVisit === currentVisit) {
              expect(
                previous.sortKey < current.sortKey ||
                  (previous.sortKey === current.sortKey &&
                    previous.id <= current.id),
              ).toBe(true);
            }
          }
        },
      ),
      { numRuns: 250 },
    );
  });

  it('derives Recent as exactly the current-user visited live Draft and Project membership', () => {
    fc.assert(
      fc.property(
        recentSelectionCaseArbitrary,
        ({ workspaces, visits, query }) => {
          const result = selectRecentWorkspaces(workspaces, visits, query);
          const currentVisits = new Map<WorkspaceId, number>();
          for (const visit of visits) {
            if (visit.userId !== query.userId) continue;
            const previous = currentVisits.get(visit.workspaceId);
            if (previous === undefined || previous < visit.lastOpenedAt) {
              currentVisits.set(visit.workspaceId, visit.lastOpenedAt);
            }
          }
          const expectedIds = new Set<WorkspaceId>();
          const workspacesById = new Map<WorkspaceId, Workspace>();
          for (const workspace of workspaces) {
            workspacesById.set(workspace.id, workspace);
            if (
              workspace.trashedAt === null &&
              workspace.location.teamId === query.teamId &&
              currentVisits.has(workspace.id)
            ) {
              expectedIds.add(workspace.id);
            }
          }

          expect(new Set(result.map((workspace) => workspace.id))).toEqual(
            expectedIds,
          );
          expect(result).toHaveLength(expectedIds.size);
          expect(
            result.some((workspace) => workspace.location.kind === 'draft'),
          ).toBe(true);
          expect(
            result.some((workspace) => workspace.location.kind === 'project'),
          ).toBe(true);

          for (const summary of result) {
            expect(summary).toMatchObject(workspacesById.get(summary.id)!);
            expect(summary.lastOpenedAt).toBe(currentVisits.get(summary.id));
            expect(summary.trashedAt).toBeNull();
          }
          for (let index = 1; index < result.length; index += 1) {
            const previous = result[index - 1]!;
            const current = result[index]!;
            expect(previous.lastOpenedAt).toBeGreaterThanOrEqual(
              current.lastOpenedAt!,
            );
            if (previous.lastOpenedAt === current.lastOpenedAt) {
              expect(
                previous.sortKey < current.sortKey ||
                  (previous.sortKey === current.sortKey &&
                    previous.id <= current.id),
              ).toBe(true);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('edge: deterministic ordering handles tied timestamps and duplicate sort keys', () => {
    const base: WorkspaceSummary = {
      id: asWorkspaceId('b'),
      name: '',
      location: {
        kind: 'draft',
        teamId: asTeamId('team'),
        ownerId: asUserId('user'),
      },
      sortKey: 'same',
      thumbnail: null,
      createdBy: asUserId('user'),
      updatedBy: asUserId('user'),
      createdAt: 0,
      updatedAt: 0,
      trashedAt: null,
      lastOpenedAt: 10,
    };
    const earlier = { ...base, id: asWorkspaceId('c'), lastOpenedAt: 9 };
    const tiedById = { ...base, id: asWorkspaceId('a') };
    const tiedBySortKey = { ...base, id: asWorkspaceId('z'), sortKey: 'alpha' };

    expect(
      sortRecentWorkspaces([base, earlier, tiedById, tiedBySortKey]).map(
        (item: WorkspaceSummary) => item.id,
      ),
    ).toEqual(['z', 'a', 'b', 'c']);
  });

  it('uses both visit-key members, including delimiter-like unicode content', () => {
    const a = workspaceVisitKey(asUserId('a:b'), asWorkspaceId('c'));
    const b = workspaceVisitKey(asUserId('a'), asWorkspaceId('b:c'));
    expect(a).not.toBe(b);
  });
});
