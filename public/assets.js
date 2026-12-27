// Every replaceable picture, sound and model the scripts load. Swap a file or change its path here;
// style.css lists the few backgrounds it uses at its top.
export const tierOf = level => level >= 8 ? 3 : level >= 4 ? 2 : 1;
const slug = (role, tier) => role.toLowerCase() + '-' + tier;

export const portraitUrl = (role, tier) => 'assets/portraits/' + slug(role, tier) + '.webp';
/** The hand-drawn set, still offered on the flat board. */
export const drawingUrl = (role, tier) => 'assets/creatures/' + role.toLowerCase() + '_t' + tier + '.png';
export const effectUrl = kind => 'assets/fx/fx_' + kind + '.png';
export const soundUrl = name => 'assets/sfx/' + name + '.wav';
/** glTF with the clips idle, walk, attack, hit, faint and cheer; eat and sleep are optional. */
export const modelUrl = (role, tier) => 'assets/models/' + slug(role, tier) + '.glb';
export const sceneryUrl = 'assets/models/scenery.glb';
