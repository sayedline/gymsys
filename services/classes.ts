import "server-only";
import { and, asc, count, eq, gte, lte, type SQL } from "drizzle-orm";
import { getDb, type Tx } from "@/db/client";
import { bookings, gymClasses, users, type GymClassRow } from "@/db/schema";
import { authorize, type Actor } from "@/lib/authorization/policy";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  getPgError,
  NotFoundError,
  PG_CHECK_VIOLATION,
} from "@/lib/errors";
import type {
  CreateClassInput,
  ListClassesQuery,
  UpdateClassInput,
} from "@/lib/validation/classes";

export type GymClassDto = GymClassRow;

async function assertActiveTrainer(db: ReturnType<typeof getDb> | Tx, trainerId: string) {
  const [trainer] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, trainerId), eq(users.role, "TRAINER"), eq(users.status, "ACTIVE")))
    .limit(1);
  if (!trainer) {
    throw new BadRequestError("INVALID_TRAINER", "trainerId must refer to an active trainer.");
  }
}

export async function listClasses(actor: Actor, query: ListClassesQuery): Promise<GymClassDto[]> {
  authorize(actor, "classes:read");
  // Default view is the upcoming timetable.
  const filters: SQL[] = [gte(gymClasses.startsAt, query.from ?? new Date())];
  if (query.to) filters.push(lte(gymClasses.startsAt, query.to));
  if (query.trainerId) filters.push(eq(gymClasses.trainerId, query.trainerId));
  if (query.status) filters.push(eq(gymClasses.status, query.status));
  return getDb()
    .select()
    .from(gymClasses)
    .where(and(...filters))
    .orderBy(asc(gymClasses.startsAt))
    .limit(query.limit)
    .offset(query.offset);
}

export async function getClass(actor: Actor, classId: string): Promise<GymClassDto> {
  authorize(actor, "classes:read");
  const [gymClass] = await getDb()
    .select()
    .from(gymClasses)
    .where(eq(gymClasses.id, classId))
    .limit(1);
  if (!gymClass) throw new NotFoundError();
  return gymClass;
}

export async function createClass(actor: Actor, input: CreateClassInput): Promise<GymClassDto> {
  authorize(actor, "classes:create");
  let trainerId: string;
  if (actor.role === "TRAINER") {
    // Trainers can only schedule classes for themselves.
    if (input.trainerId && input.trainerId !== actor.id) throw new ForbiddenError();
    trainerId = actor.id;
  } else {
    if (!input.trainerId) {
      throw new BadRequestError("TRAINER_REQUIRED", "trainerId is required.");
    }
    await assertActiveTrainer(getDb(), input.trainerId);
    trainerId = input.trainerId;
  }
  const [gymClass] = await getDb()
    .insert(gymClasses)
    .values({
      name: input.name,
      description: input.description ?? null,
      trainerId,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      capacity: input.capacity,
    })
    .returning();
  return gymClass;
}

export async function updateClass(
  actor: Actor,
  classId: string,
  input: UpdateClassInput,
): Promise<GymClassDto> {
  authorize(actor, "classes:update");
  if (actor.role === "TRAINER" && input.trainerId !== undefined) {
    throw new ForbiddenError("TRAINER_REASSIGNMENT", "Only an administrator can reassign a class.");
  }

  try {
    return await getDb().transaction(async (tx) => {
      // Row lock: serializes against concurrent bookings and other updates of this class.
      const [current] = await tx
        .select()
        .from(gymClasses)
        .where(eq(gymClasses.id, classId))
        .for("update");
      if (!current) throw new NotFoundError();
      if (actor.role === "TRAINER" && current.trainerId !== actor.id) throw new ForbiddenError();

      const startsAt = input.startsAt ?? current.startsAt;
      const endsAt = input.endsAt ?? current.endsAt;
      if (endsAt <= startsAt) {
        throw new BadRequestError("INVALID_SCHEDULE", "endsAt must be after startsAt.");
      }
      if (input.trainerId) await assertActiveTrainer(tx, input.trainerId);

      if (input.capacity !== undefined) {
        const [{ confirmed }] = await tx
          .select({ confirmed: count() })
          .from(bookings)
          .where(and(eq(bookings.classId, classId), eq(bookings.status, "CONFIRMED")));
        if (input.capacity < confirmed) {
          throw new ConflictError(
            "CAPACITY_BELOW_BOOKINGS",
            "Capacity cannot be lower than the number of confirmed bookings.",
          );
        }
      }

      const [updated] = await tx
        .update(gymClasses)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.trainerId !== undefined ? { trainerId: input.trainerId } : {}),
          ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
          ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
          ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        })
        .where(eq(gymClasses.id, classId))
        .returning();

      // Cancelling a class cancels its confirmed bookings in the same transaction.
      if (input.status === "CANCELLED" && current.status !== "CANCELLED") {
        await tx
          .update(bookings)
          .set({ status: "CANCELLED", cancelledAt: new Date() })
          .where(and(eq(bookings.classId, classId), eq(bookings.status, "CONFIRMED")));
      }
      return updated;
    });
  } catch (error) {
    if (getPgError(error)?.code === PG_CHECK_VIOLATION) {
      throw new BadRequestError("CONSTRAINT_VIOLATION", "The update violates a class constraint.");
    }
    throw error;
  }
}
