// The studio's popup guide, for everyone: guest, client, staff, admin. Which tour shows depends on the screen.
// The "?" button on the photo (event 'eye:guide') replays the room tour.
import { useAuth } from '../auth';
import { useStore } from '../store';
import { Coach, type Step } from './Coach';

const TOURS: Record<'details' | 'home' | 'start' | 'room' | 'generate', Step[]> = {
  details: [
    { sel: '[data-testid=lead-name]', title: 'Your details', text: 'Type the name and mobile number. That is all we need.' },
    { sel: '[data-testid=lead-continue]', title: 'Then continue', text: 'Tap here to start designing.' },
  ],
  home: [
    { sel: '[data-testid=new-visitor]', title: 'Start a new visitor', text: 'Tap here when someone new walks in.' },
    { sel: '[data-testid=my-history]', title: 'Your visitors', text: 'Everyone you helped is listed here. Tap one to open their designs.' },
  ],
  start: [
    { sel: '[data-testid=custom-card]', title: 'Upload your room', text: 'Take a photo now, or pick one from your phone.' },
    { sel: '[data-testid=guest-demo]', title: 'Or try our demo room', text: 'No photo with you? Start with our room.' },
  ],
  room: [
    { sel: '[data-testid^=cat-]:not([data-testid=cat-groups])', title: 'Choose what to change', text: 'Wall, floor, door, lights and more. Tap the one you want.', bar: true },
    { sel: '[data-testid=tool-draw]', title: 'Mark that part', text: 'Draw around it on the photo with your finger.' },
    { sel: '[data-testid=prompt-open]', title: 'Or just type it', text: 'Write what you want, like "make the wall light blue".' },
    { sel: '[data-testid=history-open]', title: 'Your history', text: 'Every design you make is kept here. Open it any time.' },
    { sel: '[data-testid=finish-share]', title: 'Finish and share', text: 'Happy with it? Send your design from here.' },
  ],
  generate: [{ sel: '[data-testid=generate]', title: 'Make my picture', text: 'Tap here and your new room appears. Swipe the photo to compare versions.' }],
};
export function Guide() {
  const user = useAuth((s) => s.user);
  const screen = useStore((s) => s.screen);
  return <Coach tours={TOURS} email={user?.email} first={!!user && screen !== 'shared'} replayTour="room" />;
}
