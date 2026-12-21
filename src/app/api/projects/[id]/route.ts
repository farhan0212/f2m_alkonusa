import { requireAuth } from '@/server/auth';
import { ValidationError, toErrorResponse } from '@/server/errors';
import {
  deleteProject,
  getProjectDetail,
  updateProject,
  upsertContract,
} from '@/server/services';
import type { ContractUpsertInput, ProjectUpdateInput } from '@/server/validation';

interface PatchBody {
  project?: Record<string, unknown> | null;
  contracts?: unknown;
}

/** GET /api/projects/[id] — detail proyek (kontrak, divisi, anggota). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  let userId: string | undefined;
  try {
    const user = await requireAuth();
    userId = user.id;
    const { id } = await params;

    return Response.json({ project: await getProjectDetail(user.id, id) });
  } catch (error) {
    return toErrorResponse(error, { route: '/api/projects/[id]', method: 'GET', userId });
  }
}

/**
 * PATCH /api/projects/[id] — pembaruan gabungan:
 * `{ project?: {...}, contracts?: [...] }`.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  let userId: string | undefined;
  try {
    const user = await requireAuth();
    userId = user.id;
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as PatchBody | null;

    if (!body || typeof body !== 'object') {
      throw new ValidationError('Payload pembaruan proyek wajib diisi.');
    }

    const projectPayload =
      body.project && typeof body.project === 'object' ? { ...body.project } : null;
    let changed = false;

    if (projectPayload && Object.keys(projectPayload).length > 0) {
      await updateProject(user.id, id, projectPayload as unknown as ProjectUpdateInput);
      changed = true;
    }

    const contracts = Array.isArray(body.contracts) ? body.contracts : [];

    for (const contract of contracts) {
      await upsertContract(user.id, id, contract as ContractUpsertInput);
      changed = true;
    }

    if (!changed) {
      throw new ValidationError('Tidak ada perubahan proyek yang dikirim.');
    }

    return Response.json({
      project: await getProjectDetail(user.id, id),
    });
  } catch (error) {
    return toErrorResponse(error, { route: '/api/projects/[id]', method: 'PATCH', userId });
  }
}

/** DELETE /api/projects/[id] — menghapus proyek beserta seluruh datanya (ADMIN). */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  let userId: string | undefined;
  try {
    const user = await requireAuth();
    userId = user.id;
    const { id } = await params;

    await deleteProject(user.id, id);

    return new Response(null, { status: 204 });
  } catch (error) {
    return toErrorResponse(error, { route: '/api/projects/[id]', method: 'DELETE', userId });
  }
}
