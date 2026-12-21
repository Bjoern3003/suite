import { releaseAusTag, pruefeVersion, githubOutput } from '../../src/shared/desktop-kit/release-tag.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';

if (isMain(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const i = args.indexOf('--image');
    const image = i >= 0 ? args[i + 1] : '';
    const release = releaseAusTag(process.env.TAG);
    pruefeVersion(release);
    process.stdout.write(githubOutput(release, image));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
