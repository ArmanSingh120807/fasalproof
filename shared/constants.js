export const DIRECTIONS = ['North', 'East', 'South', 'West'];

export const CLAIM_CAUSES = [
  'heavy rainfall',
  'flood or waterlogging',
  'hailstorm',
  'drought',
  'wind or storm',
  'other'
];

export const CLAIM_STATUSES = [
  'Submitted',
  'Under review',
  'Evidence requested',
  'Inspection required',
  'Approval recommended'
];

export const GPS_SOURCES = ['device', 'manual'];

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_IMAGE_EDGE_PX = 1400;
export const MIN_FARM_AREA_ACRES = 0.01;
export const MAX_FARM_AREA_ACRES = 10000;
export const UNCERTAIN_GPS_ACCURACY_M = 150;

export const ALLOWED_OFFICER_TRANSITIONS = {
  'Submitted': ['Under review'],
  'Under review': ['Evidence requested', 'Inspection required', 'Approval recommended'],
  'Inspection required': ['Under review']
};
