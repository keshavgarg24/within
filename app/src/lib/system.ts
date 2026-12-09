// Android (and the type-checking fallback): only the home screen widget exists.
import type { FamilyWidgetProps } from '@/widgets/types';
import type { FamilyActivityProps } from '@/widgets/FamilyActivity';
import { familyWidget } from '@/widgets/FamilyWidget.android';

export function updateWidget(props: FamilyWidgetProps) {
  try {
    familyWidget.updateSnapshot(props);
  } catch {
    /* no widget placed */
  }
}
export function publishPeople(_people: { id: string; title: string }[]) {}
export function registerActivities(): () => void {
  return () => {};
}
export function showActivity(_props: FamilyActivityProps) {}
export function endActivity(_userId: string) {}
export async function provisionSiri() {}
export async function revokeSiri() {}
