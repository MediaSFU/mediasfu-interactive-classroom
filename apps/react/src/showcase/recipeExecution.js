import {
  getExperienceRecipe,
} from './experienceRecipes';
import {
  RECIPE_ROLES,
  normalizeRecipeRole,
  recipeRoleCanManageMedia,
  buildSolutionRoomJoinOptions,
  solutionRecipeJoinOptions,
  solutionRecipeActionState,
  solutionMediaActionState,
} from './solutionCapsuleRecipe';

// Compatibility exports for the existing internal recipe runner. The custom
// showcase path imports the pure module directly, so it never reaches the
// widget broker through this catalog facade.
export {
  RECIPE_ROLES,
  normalizeRecipeRole,
  recipeRoleCanManageMedia,
  solutionRecipeJoinOptions as recipeJoinOptions,
  solutionRecipeActionState as recipeActionState,
  solutionMediaActionState as mediaActionState,
  buildSolutionRoomJoinOptions as buildRoomJoinOptions,
};

export const RECIPE_EXECUTION_STATES = Object.freeze([
  'idle',
  'provisioning',
  'joining',
  'ready',
  'leaving',
  'ended',
  'error',
]);
export const CREATE_JOIN_MEDIA_RECIPE_ID = 'create-join-media-v1';
// Keep the mounted runner deliberately narrower than the recipe catalog. The
// isolated lifecycle recipes describe and verify individual semantics, but the
// current headless panel mounts the complete create/join flow only.
export const RECIPE_RUNTIME_ALLOWLIST = Object.freeze([
  CREATE_JOIN_MEDIA_RECIPE_ID,
]);
export function selectRecipeRuntime(recipeId = CREATE_JOIN_MEDIA_RECIPE_ID) {
  const requestedId = typeof recipeId === 'string' ? recipeId : '';
  const recipe = getExperienceRecipe(requestedId);
  if (!recipe) {
    return Object.freeze({
      recipe: null,
      recipeId: requestedId,
      mode: 'unavailable',
      executable: false,
      reason: 'This recipe is not in the allowlisted foundation catalog.',
    });
  }
  if (RECIPE_RUNTIME_ALLOWLIST.includes(recipe.id)) {
    return Object.freeze({
      recipe,
      recipeId: recipe.id,
      mode: 'runtime',
      executable: true,
      reason: 'This recipe is mounted by the internal create/join runtime.',
    });
  }
  return Object.freeze({
    recipe,
    recipeId: recipe.id,
    mode: 'guide-only',
    executable: false,
    reason: 'This fixture documents one lifecycle boundary; it does not mount an independent SDK session.',
  });
}

export function buildRecipeJoinLink(
  roomName,
  locationLike,
  runId = '',
  widgetKey = '',
  credentialMode = 'managed',
) {
  if (!roomName) return '';
  const origin = locationLike?.origin || (typeof window !== 'undefined' ? window.location.origin : '');
  const query = new URLSearchParams({
    recipe: CREATE_JOIN_MEDIA_RECIPE_ID,
    role: 'participant',
    room: roomName,
  });
  if (/^recipe-[a-z0-9]{1,10}-[a-z0-9]{5}$/i.test(runId)) query.set('run', runId);
  if (/^wk_sc_[A-Za-z0-9_-]{40}$/.test(widgetKey)) query.set('widget', widgetKey);
  if (credentialMode === 'bring-your-own') query.set('mode', 'byo');
  return origin ? `${origin}/solution-capsules/internal?${query.toString()}` : roomName;
}

export function readRecipeJoinRequest(locationLike) {
  const params = new URLSearchParams(locationLike?.search || '');
  if (params.get('recipe') !== CREATE_JOIN_MEDIA_RECIPE_ID) return null;
  const roomName = params.get('room')?.trim() || '';
  if (!roomName) return null;
  const runId = params.get('run') || '';
  const widgetKey = params.get('widget') || '';
  const credentialMode = params.get('mode') === 'byo' ? 'bring-your-own' : 'managed';
  return Object.freeze({
    role: 'participant',
    roomName,
    runId: /^recipe-[a-z0-9]{1,10}-[a-z0-9]{5}$/i.test(runId) ? runId : '',
    widgetKey: /^wk_sc_[A-Za-z0-9_-]{40}$/.test(widgetKey) ? widgetKey : '',
    mode: credentialMode,
  });
}

export function createRecipeRunId(now = Date.now(), random = Math.random()) {
  const timePart = Number(now).toString(36);
  const randomPart = Math.floor(Number(random) * 0xFFFFFF).toString(36).padStart(5, '0');
  return `recipe-${timePart}-${randomPart}`;
}

export function recipeEvidenceEntry(runId, event, status = 'observed') {
  return Object.freeze({
    runId,
    event,
    status,
    at: new Date().toISOString(),
  });
}
