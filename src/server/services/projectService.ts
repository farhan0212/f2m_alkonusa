import { Prisma, type ProjectStatus, type SystemRole } from "@prisma/client";

import { db, withTransaction } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import {
  assertFieldPermissions,
  authorizeGlobalAccess,
  authorizeProjectAccess,
  logActivity,
} from "../rbac";
import {
  decimalToMoneyString,
  decimalToString,
  pickDefined,
} from "../serializers";
import { formatDatabaseDate, toDatabaseDate } from "../validation/dates";
import {
  contractUpsertSchema,
  projectCreateSchema,
  projectUpdateSchema,
  projectMemberSchemaInput,
  type ContractUpsertInput,
  type ProjectCreateInput,
  type ProjectMemberInput,
  type ProjectUpdateInput,
} from "../validation";
import { sumMoney } from "../../core/engine";

export const STANDARD_DIVISIONS = [
  { code: "A", name: "PEKERJAAN HVAC", sortOrder: 1 },
  { code: "B", name: "PEKERJAAN MEKANIKAL", sortOrder: 2 },
  { code: "C", name: "PEKERJAAN ELEKTRIKAL", sortOrder: 3 },
  { code: "D", name: "PEKERJAAN ELEKTRONIK", sortOrder: 4 },
  { code: "E", name: "PEKERJAAN LAIN-LAIN", sortOrder: 5 },
] as const;

export interface ProjectSummaryDTO {
  id: string;
  code: string;
  name: string;
  location: string | null;
  ownerName: string | null;
  status: ProjectStatus;
  startDate: string | null;
  cashFlow: {
    startYear: number;
    startMonth: number;
    endYear: number;
    endMonth: number;
  };
  contractValue: string;
  contractCount: number;
  divisionCount: number;
  budgetItemCount: number;
}

export interface ProjectDetailDTO extends ProjectSummaryDTO {
  contracts: Array<{
    id: string;
    type: string;
    name: string;
    contractValue: string;
    dpPercentage: string;
    retentionPercentage: string;
    dpPaymentYear: number | null;
    dpPaymentMonth: number | null;
    signedDate: string | null;
    sortOrder: number;
    billingMethod: string;
    billingTopDays: number;
    retentionPeriodMonths: number | null;
    progressPlanCount: number;
  }>;
  divisions: Array<{
    id: string;
    code: string;
    name: string;
    sortOrder: number;
    itemCount: number;
  }>;
  members: Array<{
    id: string;
    userId: string;
    name: string;
    username: string;
    email: string | null;
    role: SystemRole;
    projectRole: SystemRole | null;
  }>;
  purchaseOrderCount: number;
  createdAt: string;
  updatedAt: string;
}

function toSummaryDto(project: {
  id: string;
  code: string;
  name: string;
  location: string | null;
  ownerName: string | null;
  status: ProjectStatus;
  startDate: Date | null;
  cashFlowStartYear: number;
  cashFlowStartMonth: number;
  cashFlowEndYear: number;
  cashFlowEndMonth: number;
  contracts: Array<{ contractValue: Prisma.Decimal }>;
  _count: { divisions: number; budgetItems: number };
}): ProjectSummaryDTO {
  const totalContractValue = sumMoney(
    project.contracts.map((contract) => contract.contractValue.toString()),
  );

  return {
    id: project.id,
    code: project.code,
    name: project.name,
    location: project.location,
    ownerName: project.ownerName,
    status: project.status,
    startDate: formatDatabaseDate(project.startDate),
    cashFlow: {
      startYear: project.cashFlowStartYear,
      startMonth: project.cashFlowStartMonth,
      endYear: project.cashFlowEndYear,
      endMonth: project.cashFlowEndMonth,
    },
    contractValue: decimalToMoneyString(totalContractValue),
    contractCount: project.contracts.length,
    divisionCount: project._count.divisions,
    budgetItemCount: project._count.budgetItems,
  };
}

/** Daftar proyek sesuai hak akses (ADMIN/DIREKSI: semua; role lain: keanggotaan). */
export async function listProjects(
  userId: string,
): Promise<ProjectSummaryDTO[]> {
  const user = await authorizeGlobalAccess(userId, []);

  const where: Prisma.ProjectWhereInput =
    user.role === "ADMIN" || user.role === "DIREKSI"
      ? {}
      : { members: { some: { userId } } };

  const projects = await db.project.findMany({
    where,
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    include: {
      contracts: { select: { contractValue: true } },
      _count: { select: { divisions: true, budgetItems: true } },
    },
  });

  return projects.map(toSummaryDto);
}

/** Detail proyek lengkap dengan kontrak, divisi, dan anggota. */
export async function getProjectDetail(
  userId: string,
  projectId: string,
): Promise<ProjectDetailDTO> {
  await authorizeProjectAccess(userId, projectId, undefined, { mode: "read" });

  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      contracts: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: { _count: { select: { progressPlans: true } } },
      },
      divisions: {
        orderBy: { sortOrder: "asc" },
        include: { _count: { select: { budgetItems: true } } },
      },
      members: {
        orderBy: { createdAt: "asc" },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              username: true,
              email: true,
              role: true,
            },
          },
        },
      },
      _count: { select: { divisions: true, budgetItems: true } },
    },
  });

  if (!project) {
    throw new NotFoundError("Proyek tidak ditemukan.");
  }

  const purchaseOrderCount = await db.purchaseOrderItem.count({
    where: { budgetItem: { projectId } },
  });

  return {
    ...toSummaryDto(project),
    contracts: project.contracts.map((contract) => ({
      id: contract.id,
      type: contract.type,
      name: contract.name,
      contractValue: decimalToMoneyString(contract.contractValue),
      dpPercentage: decimalToMoneyString(contract.dpPercentage),
      retentionPercentage: decimalToMoneyString(contract.retentionPercentage),
      dpPaymentYear: contract.dpPaymentYear,
      dpPaymentMonth: contract.dpPaymentMonth,
      signedDate: formatDatabaseDate(contract.signedDate),
      sortOrder: contract.sortOrder,
      billingMethod: contract.billingMethod,
      billingTopDays: contract.billingTopDays,
      retentionPeriodMonths: contract.retentionPeriodMonths,
      progressPlanCount: contract._count.progressPlans,
    })),
    divisions: project.divisions.map((division) => ({
      id: division.id,
      code: division.code,
      name: division.name,
      sortOrder: division.sortOrder,
      itemCount: division._count.budgetItems,
    })),
    members: project.members.map((member) => ({
      id: member.id,
      userId: member.userId,
      name: member.user.name,
      username: member.user.username,
      email: member.user.email,
      role: member.user.role,
      projectRole: member.projectRole,
    })),
    purchaseOrderCount,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

/** Memastikan 5 divisi pekerjaan standar tersedia (idempoten). */
export async function ensureStandardDivisions(
  tx: Prisma.TransactionClient,
  projectId: string,
): Promise<void> {
  await tx.division.createMany({
    data: STANDARD_DIVISIONS.map((division) => ({
      projectId,
      code: division.code,
      name: division.name,
      sortOrder: division.sortOrder,
    })),
    skipDuplicates: true,
  });
}

/** Membuat proyek baru (1 Master = 1 Proyek) beserta 5 divisi standar dan kontraknya. */
export async function createProject(
  userId: string,
  input: ProjectCreateInput,
): Promise<ProjectDetailDTO> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);
  const parsed = projectCreateSchema.parse(input);

  const existing = await db.project.findUnique({
    where: { code: parsed.code },
  });

  if (existing) {
    throw new ConflictError(`Kode proyek "${parsed.code}" sudah digunakan.`);
  }

  const { contracts, members, ...projectFields } = parsed;

  assertFieldPermissions(user.role, "Project", projectFields, "CREATE");

  for (const contract of contracts) {
    assertFieldPermissions(
      user.role,
      "Contract",
      pickDefined({
        type: contract.type,
        name: contract.name,
        contractValue: contract.contractValue,
        dpPercentage: contract.dpPercentage,
        retentionPercentage: contract.retentionPercentage,
        dpPaymentYear: contract.dpPaymentYear,
        dpPaymentMonth: contract.dpPaymentMonth,
        signedDate: contract.signedDate,
        sortOrder: contract.sortOrder,
      }),
      "CREATE",
    );
  }

  const projectId = await withTransaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        code: projectFields.code,
        name: projectFields.name,
        location: projectFields.location ?? null,
        ownerName: projectFields.ownerName ?? null,
        status: projectFields.status ?? "PERENCANAAN",
        startDate: toDatabaseDate(projectFields.startDate ?? null),
        cashFlowStartYear: projectFields.cashFlowStartYear,
        cashFlowStartMonth: projectFields.cashFlowStartMonth,
        cashFlowEndYear: projectFields.cashFlowEndYear,
        cashFlowEndMonth: projectFields.cashFlowEndMonth,
      },
    });

    await logActivity(
      {
        userId,
        action: "CREATE",
        entityName: "Project",
        entityId: project.id,
        newValue: {
          code: project.code,
          name: project.name,
          status: project.status,
          cashFlowStartYear: project.cashFlowStartYear,
          cashFlowStartMonth: project.cashFlowStartMonth,
          cashFlowEndYear: project.cashFlowEndYear,
          cashFlowEndMonth: project.cashFlowEndMonth,
        },
      },
      tx,
    );

    for (const division of STANDARD_DIVISIONS) {
      const created = await tx.division.create({
        data: {
          projectId: project.id,
          code: division.code,
          name: division.name,
          sortOrder: division.sortOrder,
        },
      });

      await logActivity(
        {
          userId,
          action: "CREATE",
          entityName: "Division",
          entityId: created.id,
          newValue: { code: created.code, name: created.name },
        },
        tx,
      );
    }

    for (const contract of contracts) {
      const createdContract = await tx.contract.create({
        data: {
          projectId: project.id,
          type: contract.type ?? "UTAMA",
          name: contract.name,
          contractValue: contract.contractValue,
          dpPercentage: contract.dpPercentage ?? "20",
          retentionPercentage: contract.retentionPercentage ?? "5",
          dpPaymentYear: contract.dpPaymentYear ?? null,
          dpPaymentMonth: contract.dpPaymentMonth ?? null,
          signedDate: toDatabaseDate(contract.signedDate ?? null),
          sortOrder: contract.sortOrder ?? 0,
        },
      });

      await logActivity(
        {
          userId,
          action: "CREATE",
          entityName: "Contract",
          entityId: createdContract.id,
          newValue: {
            projectId: project.id,
            type: createdContract.type,
            name: createdContract.name,
            contractValue: decimalToString(createdContract.contractValue),
          },
        },
        tx,
      );
    }

    for (const member of members ?? []) {
      const createdMember = await tx.projectMember.create({
        data: {
          projectId: project.id,
          userId: member.userId,
          projectRole: member.projectRole ?? null,
        },
      });

      await logActivity(
        {
          userId,
          action: "CREATE",
          entityName: "ProjectMember",
          entityId: createdMember.id,
          newValue: {
            projectId: project.id,
            userId: member.userId,
            projectRole: member.projectRole ?? null,
          },
        },
        tx,
      );
    }

    return project.id;
  });

  return getProjectDetail(userId, projectId);
}

/** Memperbarui identitas/rentang cash flow/lead-time proyek. */
export async function updateProject(
  userId: string,
  projectId: string,
  input: ProjectUpdateInput,
): Promise<ProjectDetailDTO> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);
  const parsed = projectUpdateSchema.parse(input);

  const project = await db.project.findUnique({ where: { id: projectId } });

  if (!project) {
    throw new NotFoundError("Proyek tidak ditemukan.");
  }

  const guardPayload = pickDefined(parsed);

  assertFieldPermissions(user.role, "Project", guardPayload, "UPDATE");

  const startYear = parsed.cashFlowStartYear ?? project.cashFlowStartYear;
  const startMonth = parsed.cashFlowStartMonth ?? project.cashFlowStartMonth;
  const endYear = parsed.cashFlowEndYear ?? project.cashFlowEndYear;
  const endMonth = parsed.cashFlowEndMonth ?? project.cashFlowEndMonth;

  if (endYear * 12 + endMonth < startYear * 12 + startMonth) {
    throw new ValidationError(
      "Periode akhir cash flow tidak boleh mendahului periode awal.",
    );
  }

  if (parsed.code !== undefined && parsed.code !== project.code) {
    const duplicate = await db.project.findUnique({
      where: { code: parsed.code },
      select: { id: true },
    });

    if (duplicate) {
      throw new ConflictError(`Kode proyek "${parsed.code}" sudah digunakan.`);
    }
  }

  const data: Prisma.ProjectUpdateInput = {
    ...(parsed.code === undefined ? {} : { code: parsed.code }),
    ...(parsed.name === undefined ? {} : { name: parsed.name }),
    ...(parsed.location === undefined ? {} : { location: parsed.location }),
    ...(parsed.ownerName === undefined ? {} : { ownerName: parsed.ownerName }),
    ...(parsed.status === undefined ? {} : { status: parsed.status }),
    ...(parsed.startDate === undefined
      ? {}
      : { startDate: toDatabaseDate(parsed.startDate) }),
    ...(parsed.cashFlowStartYear === undefined
      ? {}
      : { cashFlowStartYear: parsed.cashFlowStartYear }),
    ...(parsed.cashFlowStartMonth === undefined
      ? {}
      : { cashFlowStartMonth: parsed.cashFlowStartMonth }),
    ...(parsed.cashFlowEndYear === undefined
      ? {}
      : { cashFlowEndYear: parsed.cashFlowEndYear }),
    ...(parsed.cashFlowEndMonth === undefined
      ? {}
      : { cashFlowEndMonth: parsed.cashFlowEndMonth }),
  };

  const before = {
    code: project.code,
    name: project.name,
    location: project.location,
    ownerName: project.ownerName,
    status: project.status,
    startDate: formatDatabaseDate(project.startDate),
    cashFlowStartYear: project.cashFlowStartYear,
    cashFlowStartMonth: project.cashFlowStartMonth,
    cashFlowEndYear: project.cashFlowEndYear,
    cashFlowEndMonth: project.cashFlowEndMonth,
  };

  await withTransaction(async (tx) => {
    const updated = await tx.project.update({ where: { id: projectId }, data });

    await logActivity(
      {
        userId,
        action: "UPDATE",
        entityName: "Project",
        entityId: projectId,
        oldValue: before,
        newValue: {
          code: updated.code,
          name: updated.name,
          location: updated.location,
          ownerName: updated.ownerName,
          status: updated.status,
          startDate: formatDatabaseDate(updated.startDate),
          cashFlowStartYear: updated.cashFlowStartYear,
          cashFlowStartMonth: updated.cashFlowStartMonth,
          cashFlowEndYear: updated.cashFlowEndYear,
          cashFlowEndMonth: updated.cashFlowEndMonth,
        },
      },
      tx,
    );
  });

  return getProjectDetail(userId, projectId);
}

/** Membuat atau memperbarui kontrak utama/addendum beserta konfigurasi DP & retensi. */
export async function upsertContract(
  userId: string,
  projectId: string,
  input: ContractUpsertInput,
): Promise<{ id: string; created: boolean }> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);
  const parsed = contractUpsertSchema.parse(input);

  const project = await db.project.findUnique({ where: { id: projectId } });

  if (!project) {
    throw new NotFoundError("Proyek tidak ditemukan.");
  }

  assertFieldPermissions(
    user.role,
    "Contract",
    pickDefined({
      type: parsed.type,
      name: parsed.name,
      contractValue: parsed.contractValue,
      dpPercentage: parsed.dpPercentage,
      retentionPercentage: parsed.retentionPercentage,
      dpPaymentYear: parsed.dpPaymentYear,
      dpPaymentMonth: parsed.dpPaymentMonth,
      signedDate: parsed.signedDate,
      sortOrder: parsed.sortOrder,
      billingMethod: parsed.billingMethod,
      billingTopDays: parsed.billingTopDays,
      retentionPeriodMonths: parsed.retentionPeriodMonths,
    }),
    parsed.id ? "UPDATE" : "CREATE",
  );

  const existing = parsed.id
    ? await db.contract.findFirst({ where: { id: parsed.id, projectId } })
    : undefined;

  if (parsed.id && !existing) {
    throw new NotFoundError("Kontrak tidak ditemukan pada proyek ini.");
  }

  // Saat mengubah kontrak tanpa menyertakan `type`, tipe lama harus
  // dipertahankan (ADDENDUM tidak boleh otomatis berubah menjadi UTAMA).
  const type = parsed.type ?? existing?.type ?? "UTAMA";

  if (type === "UTAMA") {
    const existingMain = await db.contract.findFirst({
      where: {
        projectId,
        type: "UTAMA",
        ...(parsed.id ? { NOT: { id: parsed.id } } : {}),
      },
    });

    if (existingMain) {
      throw new ConflictError(
        "Proyek sudah memiliki kontrak utama. Gunakan tipe ADDENDUM.",
      );
    }
  }

  const duplicateName = await db.contract.findFirst({
    where: {
      projectId,
      type,
      name: parsed.name,
      ...(parsed.id ? { NOT: { id: parsed.id } } : {}),
    },
  });

  if (duplicateName) {
    throw new ConflictError(
      `Kontrak "${parsed.name}" sudah ada pada proyek ini.`,
    );
  }

  if (parsed.id && existing) {
    await withTransaction(async (tx) => {
      const updated = await tx.contract.update({
        where: { id: existing.id },
        data: {
          type,
          name: parsed.name,
          contractValue: parsed.contractValue,
          // Field opsional yang tidak dikirim harus dipertahankan, bukan
          // dikembalikan ke nilai default (mencegah reset DP/retensi diam-diam).
          dpPercentage: parsed.dpPercentage ?? existing.dpPercentage.toString(),
          retentionPercentage:
            parsed.retentionPercentage ?? existing.retentionPercentage.toString(),
          dpPaymentYear:
            parsed.dpPaymentYear === undefined
              ? existing.dpPaymentYear
              : parsed.dpPaymentYear,
          dpPaymentMonth:
            parsed.dpPaymentMonth === undefined
              ? existing.dpPaymentMonth
              : parsed.dpPaymentMonth,
          signedDate:
            parsed.signedDate === undefined
              ? existing.signedDate
              : toDatabaseDate(parsed.signedDate),
          sortOrder: parsed.sortOrder ?? existing.sortOrder,
          billingMethod: parsed.billingMethod ?? existing.billingMethod,
          billingTopDays: parsed.billingTopDays ?? existing.billingTopDays,
          retentionPeriodMonths:
            parsed.retentionPeriodMonths === undefined
              ? existing.retentionPeriodMonths
              : parsed.retentionPeriodMonths,
        },
      });

      await logActivity(
        {
          userId,
          action: "UPDATE",
          entityName: "Contract",
          entityId: updated.id,
          oldValue: {
            type: existing.type,
            name: existing.name,
            contractValue: decimalToString(existing.contractValue),
            dpPercentage: decimalToString(existing.dpPercentage),
            retentionPercentage: decimalToString(existing.retentionPercentage),
            dpPaymentYear: existing.dpPaymentYear,
            dpPaymentMonth: existing.dpPaymentMonth,
            billingMethod: existing.billingMethod,
            billingTopDays: existing.billingTopDays,
            retentionPeriodMonths: existing.retentionPeriodMonths,
          },
          newValue: {
            type: updated.type,
            name: updated.name,
            contractValue: decimalToString(updated.contractValue),
            dpPercentage: decimalToString(updated.dpPercentage),
            retentionPercentage: decimalToString(updated.retentionPercentage),
            dpPaymentYear: updated.dpPaymentYear,
            dpPaymentMonth: updated.dpPaymentMonth,
            billingMethod: updated.billingMethod,
            billingTopDays: updated.billingTopDays,
            retentionPeriodMonths: updated.retentionPeriodMonths,
          },
        },
        tx,
      );
    });

    return { id: parsed.id, created: false };
  }

  const contractId = await withTransaction(async (tx) => {
    const created = await tx.contract.create({
      data: {
        projectId,
        type,
        name: parsed.name,
        contractValue: parsed.contractValue,
        dpPercentage: parsed.dpPercentage ?? "20",
        retentionPercentage: parsed.retentionPercentage ?? "5",
        dpPaymentYear: parsed.dpPaymentYear ?? null,
        dpPaymentMonth: parsed.dpPaymentMonth ?? null,
        signedDate: toDatabaseDate(parsed.signedDate ?? null),
        sortOrder: parsed.sortOrder ?? 0,
        billingMethod: parsed.billingMethod ?? 'PROGRES_BULANAN',
        billingTopDays: parsed.billingTopDays ?? 30,
        retentionPeriodMonths: parsed.retentionPeriodMonths ?? null,
      },
    });

    await logActivity(
      {
        userId,
        action: "CREATE",
        entityName: "Contract",
        entityId: created.id,
        newValue: {
          projectId,
          type: created.type,
          name: created.name,
          contractValue: decimalToString(created.contractValue),
        },
      },
      tx,
    );

    return created.id;
  });

  return { id: contractId, created: true };
}

export async function deleteContract(
  userId: string,
  projectId: string,
  contractId: string,
): Promise<void> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);

  const contract = await db.contract.findFirst({
    where: { id: contractId, projectId },
    include: { _count: { select: { progressPlans: true } } },
  });

  if (!contract) {
    throw new NotFoundError("Kontrak tidak ditemukan pada proyek ini.");
  }

  assertFieldPermissions(user.role, "Contract", {}, "DELETE");

  await withTransaction(async (tx) => {
    await tx.contract.delete({ where: { id: contractId } });

    await logActivity(
      {
        userId,
        action: "DELETE",
        entityName: "Contract",
        entityId: contractId,
        oldValue: {
          projectId,
          name: contract.name,
          type: contract.type,
          contractValue: decimalToString(contract.contractValue),
          progressPlanCount: contract._count.progressPlans,
        },
      },
      tx,
    );
  });
}

export async function deleteProject(
  userId: string,
  projectId: string,
): Promise<void> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);

  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      _count: {
        select: {
          divisions: true,
          budgetItems: true,
          contracts: true,
          members: true,
          snapshots: true,
        },
      },
    },
  });

  if (!project) {
    throw new NotFoundError("Proyek tidak ditemukan.");
  }

  const purchaseOrderCount = await db.purchaseOrderItem.count({
    where: { budgetItem: { projectId } },
  });

  assertFieldPermissions(user.role, "Project", {}, "DELETE");

  await withTransaction(async (tx) => {
    await tx.project.delete({ where: { id: projectId } });

    await logActivity(
      {
        userId,
        action: "DELETE",
        entityName: "Project",
        entityId: projectId,
        oldValue: {
          code: project.code,
          name: project.name,
          contractCount: project._count.contracts,
          divisionCount: project._count.divisions,
          budgetItemCount: project._count.budgetItems,
          purchaseOrderCount,
          memberCount: project._count.members,
          snapshotCount: project._count.snapshots,
        },
      },
      tx,
    );
  });
}

const DUPLICATE_PROJECT_MEMBER_MESSAGE =
  "Pengguna ini sudah terdaftar sebagai anggota pada proyek ini.";

/** Menambahkan keanggotaan pengguna pada proyek. */
export async function upsertProjectMember(
  userId: string,
  projectId: string,
  input: ProjectMemberInput,
): Promise<{ id: string }> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);
  const parsed = projectMemberSchemaInput.parse(input);
  const projectRole = parsed.projectRole ?? null;

  const [project, targetUser] = await Promise.all([
    db.project.findUnique({ where: { id: projectId }, select: { id: true } }),
    db.user.findUnique({ where: { id: parsed.userId }, select: { id: true } }),
  ]);

  if (!project) {
    throw new NotFoundError("Proyek tidak ditemukan.");
  }

  if (!targetUser) {
    throw new NotFoundError("Pengguna tidak ditemukan.");
  }

  assertFieldPermissions(user.role, "ProjectMember", parsed, "CREATE");

  const existingMember = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: parsed.userId } },
    select: { id: true },
  });

  if (existingMember) {
    throw new ConflictError(DUPLICATE_PROJECT_MEMBER_MESSAGE);
  }

  let member: { id: string; projectRole: SystemRole | null };

  try {
    member = await db.projectMember.create({
      data: {
        projectId,
        userId: parsed.userId,
        projectRole,
      },
      select: { id: true, projectRole: true },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ConflictError(DUPLICATE_PROJECT_MEMBER_MESSAGE);
    }

    throw error;
  }

  // Kegagalan audit log tidak boleh membatalkan atau menggantung response utama.
  try {
    await logActivity({
      userId,
      action: "CREATE",
      entityName: "ProjectMember",
      entityId: member.id,
      newValue: {
        projectId,
        userId: parsed.userId,
        projectRole: member.projectRole,
      },
    });
  } catch (logError) {
    console.error("[projectService] Gagal menulis ActivityLog ProjectMember:", logError);
  }

  return { id: member.id };
}

export async function removeProjectMember(
  userId: string,
  projectId: string,
  memberId: string,
): Promise<void> {
  const user = await authorizeGlobalAccess(userId, ["ADMIN"]);

  const member = await db.projectMember.findFirst({
    where: { id: memberId, projectId },
  });

  if (!member) {
    throw new NotFoundError("Keanggotaan proyek tidak ditemukan.");
  }

  assertFieldPermissions(user.role, "ProjectMember", {}, "DELETE");

  await withTransaction(async (tx) => {
    await tx.projectMember.delete({ where: { id: memberId } });

    await logActivity(
      {
        userId,
        action: "DELETE",
        entityName: "ProjectMember",
        entityId: memberId,
        oldValue: {
          projectId,
          userId: member.userId,
          projectRole: member.projectRole,
        },
      },
      tx,
    );
  });
}

export interface AssignableUserDTO {
  id: string;
  name: string;
  username: string;
  email: string | null;
  role: SystemRole;
}

/** Daftar pengguna aktif untuk pemilihan anggota proyek (khusus ADMIN). */
export async function listAssignableUsers(
  userId: string,
): Promise<AssignableUserDTO[]> {
  await authorizeGlobalAccess(userId, ["ADMIN"]);

  const users = await db.user.findMany({
    where: { isActive: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
    select: { id: true, name: true, username: true, email: true, role: true },
  });

  return users;
}
