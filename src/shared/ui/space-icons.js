
export const SPACE_ICONS = {
  root: 'home-city-outline',
  building: 'office-building',
  buildingPart: 'domain',
  floor: 'view-dashboard-outline',
  room: 'door',
  stairway: 'stairs-box',
  corridor: 'floor-plan',
  cabinet: 'wardrobe-outline',
};

export const USAGE_ICONS = {
  storeroom: 'package-variant',
  dressingroom: 'hanger',
  bathroom: 'bathtub-outline',
  balcony: 'balcony',
  meetingroom: 'account-group',
  office: 'desk',
  hall: 'door-open',
  entrance: 'door-sliding-open',
  diningroom: 'silverware-fork-knife',
  fitness: 'dumbbell',
  corridor: 'floor-plan',
  garage: 'garage',
  garden: 'tree',
  utility: 'washing-machine',
  hometheater: 'theater',
  nursery: 'soccer',
  kitchen: 'chef-hat',
  mediaroom: 'television',
  parking: 'alpha-p-box',
  pool: 'pool',
  bedroom: 'bed-outline',
  technical: 'tools',
  terrace: 'umbrella-beach-outline',
  toilet: 'toilet',
  staircase: 'stairs-box',
  wellness: 'spa-outline',
  livingroom: 'sofa-single-outline',
};

export function spaceIcon(space) {
  if (!space) return { icon: SPACE_ICONS.root, iconCls: 'is-space-root' };
  if (space.usage && USAGE_ICONS[space.usage]) return { icon: USAGE_ICONS[space.usage], iconCls: `is-usage-${space.usage}` };
  return { icon: SPACE_ICONS[space.type] ?? SPACE_ICONS.room, iconCls: `is-space-${space.type}` };
}
