// A mistake in one tap handler or timer must not close the app. In release builds React Native ends the process on
// any uncaught error; this keeps it running and says something went wrong instead. Errors while drawing a screen are
// caught by the screen's error boundary (app/_layout).
import { useToasts } from '@/store/toasts';

type Handler = (error: unknown, isFatal?: boolean) => void;
const utils = (globalThis as { ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void } }).ErrorUtils;

let last = 0;

if (utils && !__DEV__) {
  utils.setGlobalHandler((error) => {
    console.warn('uncaught', error);
    if (Date.now() - last < 10_000) return;
    last = Date.now();
    useToasts.getState().push({ title: 'That did not work', body: 'Please try again.', icon: 'alert-circle' });
  });
}
