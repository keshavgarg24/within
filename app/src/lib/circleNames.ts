const FAMILY = ['Home Base', 'The Nest', 'Under One Roof', 'Dinner Table', 'Family Orbit', 'Our Place', 'Home Team', 'Porch Light', 'Close Knit', 'Kitchen Table'];
const FRIENDS = ['The Crew', 'Late Night Club', 'Weekend Plans', 'Group Chat IRL', 'Good Company', 'Usual Suspects', 'Road Trip', 'Side Quest', 'Same Page', 'Golden Hour'];
const OTHER = ['The Team', 'Study Group', 'Neighbours', 'Game Night', 'Carpool', 'Book Club', 'Run Club', 'Trip Squad'];

/** A few friendly starting points for a new circle's name. */
export function nameIdeas(kind: 'family' | 'friends' | 'other', lastName?: string): string[] {
  const pool = kind === 'family' ? FAMILY : kind === 'friends' ? FRIENDS : OTHER;
  const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, 4);
  return kind === 'family' && lastName ? [`The ${lastName}s`, ...shuffled.slice(0, 3)] : shuffled;
}
