import { schema } from '@sesizo/db';
import { z } from 'zod';

/*
 * Harta orașului: ce poate pune primăria pe hartă și cum arată un punct (pentru personal și,
 * fără câmpurile interne, pentru cetățeni).
 */

const { MAP_ITEM_KINDS, MAP_ITEM_STATUSES, OUTAGE_UTILITIES } = schema;
export type MapItemRow = typeof schema.mapItems.$inferSelect;

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );
const When = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

const Fields = z.object({
  kind: z.enum(MAP_ITEM_KINDS),
  utility: z.enum(OUTAGE_UTILITIES).nullable().optional(),
  title: z.string().trim().min(3).max(120),
  description: optionalText(2000),
  address: optionalText(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusMeters: z.number().int().min(10).max(5000).nullable().optional(),
  status: z.enum(MAP_ITEM_STATUSES),
  startsAt: When.optional(),
  endsAt: When.nullable().optional(),
  isPublic: z.boolean(),
});

const rules = <T extends z.ZodType<Partial<z.infer<typeof Fields>>>>(s: T) =>
  s
    .refine((b) => !b.kind || (b.kind === 'outage') === Boolean(b.utility), {
      message: 'La avarie alege ce e afectat (apă, curent etc.); la celelalte, nimic.',
      path: ['utility'],
    })
    .refine((b) => !b.startsAt || !b.endsAt || b.endsAt > b.startsAt, {
      message: 'Sfârșitul trebuie să fie după început.',
      path: ['endsAt'],
    })
    .refine((b) => (b.lat === undefined) === (b.lng === undefined), {
      message: 'Locul are nevoie de ambele coordonate.',
      path: ['lat'],
    });

export const CreateBody = rules(
  Fields.extend({
    status: Fields.shape.status.default('active'),
    isPublic: Fields.shape.isPublic.default(true),
  }),
);
// La modificare: doar câmpurile trimise se schimbă (tipul nu se schimbă după creare).
export const UpdateBody = rules(Fields.omit({ kind: true }).partial());

/** Un punct, pentru personal. */
export function staffView(r: MapItemRow) {
  return {
    id: r.id,
    kind: r.kind,
    utility: r.utility,
    title: r.title,
    description: r.description,
    address: r.address,
    location: { lat: r.location.y, lng: r.location.x },
    radiusMeters: r.radiusMeters,
    status: r.status,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    isPublic: r.isPublic,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** Un punct, pentru cetățeni: fără câmpurile interne (cine l-a pus, dacă e ascuns). */
export function publicView(r: MapItemRow) {
  const v = staffView(r);
  return {
    id: v.id,
    kind: v.kind,
    utility: v.utility,
    title: v.title,
    description: v.description,
    address: v.address,
    location: v.location,
    radiusMeters: v.radiusMeters,
    status: v.status,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
    updatedAt: v.updatedAt,
  };
}
