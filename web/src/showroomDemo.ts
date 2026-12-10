// Start screen "Showroom demo": one sample photo per showroom category (existing demo room photos in public/studio/rooms).
// "Try it on this photo" feeds the photo into the normal upload flow (CustomStart), never the old demo-room mode.
import { DATA } from './loader';

export type SamplePhoto = { room: string; name: string };

const LIVING: SamplePhoto = { room: 'living-01', name: 'Living room' };
const OFFICE: SamplePhoto = { room: 'office-01', name: 'Office' };
const BEDROOM: SamplePhoto = { room: 'bedroom-01', name: 'Bedroom' };
const BATHROOM: SamplePhoto = { room: 'bathroom-01', name: 'Bathroom' };

/** showroom category id -> its sample photo (in the showroom order) */
export const SAMPLE_PHOTOS: Record<string, SamplePhoto> = {
  veneer: LIVING, laminate: BEDROOM, wall: LIVING, floor: OFFICE, door: BEDROOM, lighting: LIVING, bed: BEDROOM, sofas: LIVING, chairs: OFFICE, bathroom: BATHROOM,
};
export const SHOWROOM_ORDER = Object.keys(SAMPLE_PHOTOS);

export const samplePhotoUrl = (p: SamplePhoto) => `${DATA}/rooms/${p.room}/photo.webp`;
/** the room name the visitor sees, e.g. "Sample · Living room" */
export const sampleRoomName = (p: SamplePhoto) => `Sample · ${p.name}`;

/** the sample photo as a File, as if the visitor had uploaded it */
export async function samplePhotoFile(p: SamplePhoto): Promise<File> {
  const r = await fetch(samplePhotoUrl(p));
  if (!r.ok) throw new Error('Could not load the sample photo. Please check your connection.');
  const blob = await r.blob();
  return new File([blob], `sample-${p.room}.webp`, { type: blob.type || 'image/webp' });
}

/** Showroom demo, step 1: the sample rooms (one photo per room type). The name decides the room's categories
 *  (Admin > Room categories), as for an uploaded photo with that name. */
export const SAMPLE_ROOMS: SamplePhoto[] = [
  LIVING, BEDROOM, { room: 'kitchen-01', name: 'Kitchen' }, BATHROOM, OFFICE,
];
