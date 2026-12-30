import os from 'node:os';
import path from 'node:path';
import { createPersonalKitService } from './service.mjs';

export const name = 'dsh-personal-kit';

const ROUTE = '/api/dsh-personal-kit/rpc';

function getService(ctx, serviceName) {
  if (!ctx || typeof ctx !== 'object') return undefined;
  if (typeof ctx.get === 'function') {
    try {
      const found = ctx.get(serviceName);
      if (found !== undefined) return found;
    } catch {
      // Fall through to the direct property lookup used by some contexts.
    }
  }
  try {
    return ctx[serviceName];
  } catch {
    return undefined;
  }
}

function getHomePath(ctx) {
  const fromService = getService(ctx, 'dshHomePath');
  if (typeof fromService === 'function') {
    try {
      const value = fromService('');
      if (value) return value;
    } catch {
      // The environment fallback below is still useful.
    }
  }
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

function getProfileDir(ctx) {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR;
  const context = getService(ctx, 'profileContext');
  if (typeof context?.dir === 'string') return context.dir;
  if (typeof context?.path === 'string') return context.path;
  return null;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function errorBody(error) {
  const message = error?.message ? String(error.message) : String(error);
  return { ok: false, error: message };
}

async function readJsonRequest(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new Error('请求体不是有效的 JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('请求体必须是 { type, payload } 对象');
  }
  return body;
}

/**
 * One host entry: a single authenticated connection.fetch route. The route is
 * provided by DSH itself, so this plugin never runs its own loopback HTTP guard.
 */
export function apply(ctx) {
  const home = getHomePath(ctx);
  const service = createPersonalKitService({
    home: () => getHomePath(ctx),
    agentsHome: process.env.DSH_AGENTS_HOME || path.join(os.homedir(), '.agents'),
    profileDir: () => getProfileDir(ctx),
    pluginManager: () => getService(ctx, 'pluginManager'),
    skillsService: () => getService(ctx, 'skills'),
    agentPresets: () => getService(ctx, 'agentPresets'),
  });

  async function dispatch(body) {
    const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
    switch (body.type) {
      case 'state':
        return service.getState({ workspace: payload.workspace });
      case 'create-library':
        return service.createLibrary({
          dir: payload.dir,
          name: payload.name,
          workspace: payload.workspace,
        });
      case 'clone-library':
        return service.cloneLibrary({
          remote: payload.remote,
          dir: payload.dir,
          branch: payload.branch,
          workspace: payload.workspace,
        });
      case 'use-existing':
        return service.useExisting({
          dir: payload.dir,
          remote: payload.remote,
          branch: payload.branch,
        });
      case 'attach-remote':
        return service.attachRemote({ remote: payload.remote, branch: payload.branch });
      case 'sync-library':
        return service.syncLibrary();
      case 'save-skill':
        return service.saveSkill({
          localId: payload.localId,
          workspace: payload.workspace,
          message: payload.message,
        });
      case 'install-skill':
        return service.installSkill({
          assetId: payload.assetId,
          targetScope: payload.targetScope,
          workspace: payload.workspace,
          projectRoot: payload.projectRoot,
        });
      case 'save-plugin':
        return service.savePlugin({ name: payload.name, message: payload.message });
      case 'install-plugin':
        return service.installPlugin({ assetId: payload.assetId, workspace: payload.workspace });
      case 'local-skills':
        return service.getLocalSkillsState({ workspace: payload.workspace });
      case 'local-skill-detail':
        return service.getLocalSkillDetail({ localId: payload.localId, workspace: payload.workspace });
      case 'library-detail':
        return service.getLibraryDetail({
          kind: payload.kind,
          assetId: payload.assetId,
          workspace: payload.workspace,
        });
      case 'set-skill-invocation':
        return service.setLocalSkillInvocation({
          localId: payload.localId,
          workspace: payload.workspace,
          modelInvocable: payload.modelInvocable,
          userInvocable: payload.userInvocable,
        });
      case 'create-local-skill':
        return service.createLocalSkill({
          name: payload.name,
          description: payload.description,
          whenToUse: payload.whenToUse,
          body: payload.body,
          scope: payload.scope,
          workspace: payload.workspace,
        });
      case 'import-local-skill':
        return service.importLocalSkill({
          sourcePath: payload.sourcePath,
          scope: payload.scope,
          workspace: payload.workspace,
        });
      case 'import-local-skill-zip':
        return service.importLocalSkillZip({
          zipBase64: payload.zipBase64,
          scope: payload.scope,
          workspace: payload.workspace,
        });
      case 'trash-local-skill':
        return service.trashLocalSkill({ localId: payload.localId, workspace: payload.workspace });
      case 'restore-trash-entry':
        return service.restoreTrashSkill({ id: payload.id });
      case 'purge-trash-entry':
        return service.purgeTrashSkill({ id: payload.id });
      default:
        throw new Error(`未知操作：${String(body.type ?? '')}`);
    }
  }

  function registerRoutes(scope) {
    const connection = getService(scope, 'connection');
    if (typeof connection?.fetch?.register !== 'function') {
      ctx.logger?.warn?.('dsh-personal-kit: connection.fetch is not available yet');
      return () => {};
    }
    const doRegister = () => connection.fetch.register({
      path: ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await readJsonRequest(request);
          const result = await dispatch(body);
          return jsonResponse({ ok: true, result: result ?? null });
        } catch (error) {
          return jsonResponse(errorBody(error), 400);
        }
      },
    });
    if (typeof scope.effect === 'function') {
      return scope.effect(doRegister, 'dsh-personal-kit: authenticated fetch route');
    }
    return doRegister();
  }

  let connectionDisposer = null;
  let connecting = false;

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      if (connectionDisposer) return;
      connecting = true;
      try {
        connectionDisposer = registerRoutes(scope);
      } finally {
        connecting = false;
      }
    });
  } else {
    connectionDisposer = registerRoutes(ctx);
  }

  // Keep the logger useful during early boot without making a missing
  // connection a fatal plugin error.
  if (!connectionDisposer && !connecting) {
    ctx.logger?.debug?.('dsh-personal-kit: waiting for DSH connection service');
  }

  return () => {
    try {
      connectionDisposer?.();
    } catch {
      // Teardown is best effort.
    }
  };
}
