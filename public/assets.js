// Every replaceable picture, sound and model the scripts load. Swap a file or change its path here;
// flat.css names the backgrounds of the flat screens. `npm run art` and `npm run sounds` make them.
export const tierOf = level => level >= 8 ? 3 : level >= 4 ? 2 : 1;
const slug = (role, tier) => role.toLowerCase() + '-' + tier;

export const portraitUrl = (role, tier) => 'assets/portraits/' + slug(role, tier) + '.webp';
/** The hand-drawn set, still offered on the flat board. */
export const drawingUrl = (role, tier) => 'assets/creatures/' + role.toLowerCase() + '_t' + tier + '.png';
export const effectUrl = kind => 'assets/fx/' + kind + '.webp';
export const soundUrl = name => 'assets/sfx/' + name + '.wav';
/** glTF with the clips idle, walk, attack, hit, faint and cheer; eat and sleep are optional. */
export const modelUrl = (role, tier) => 'assets/models/' + slug(role, tier) + '.glb';
export const sceneryUrl = 'assets/models/scenery.glb';
