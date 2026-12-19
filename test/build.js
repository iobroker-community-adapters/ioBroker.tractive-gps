const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Checks the output of "npm run build". It is not in Git, so this runs after the build:
// locally with "npm run build && npm run test:build", in CI as extra test of the adapter-tests job.
const adapterRoot = path.join(__dirname, '..');
const widgetDirectory = path.join(adapterRoot, 'widgets', 'tractive-gps');

describe('Validate the built adapter', () => {
    it('contains the compiled main file', () => {
        assert.equal(fs.existsSync(path.join(adapterRoot, require('../package.json').main)), true);
    });
});

describe('Validate the built classic VIS 1 widget', () => {
    it('ships the implementation, styles, and Leaflet runtime', () => {
        const vis1 = path.join(widgetDirectory, 'vis1');
        for (const file of [
            path.join(vis1, 'tractive-gps-vis1.js'),
            path.join(vis1, 'tractive-gps-vis1.css'),
            path.join(vis1, 'vendor', 'leaflet', 'leaflet.js'),
            path.join(vis1, 'vendor', 'leaflet', 'leaflet.css'),
            path.join(vis1, 'vendor', 'leaflet', 'LICENSE'),
        ]) {
            assert.equal(fs.existsSync(file), true, `${file} must be built`);
        }
    });
});

describe('Validate the built native VIS 2 widget', () => {
    it('ships a module-federation manifest built with React 19 and MUI 9', () => {
        const manifest = JSON.parse(fs.readFileSync(path.join(widgetDirectory, 'mf-manifest.json'), 'utf8'));
        const sharedVersions = Object.fromEntries(manifest.shared.map(dependency => [dependency.name, dependency.version]));
        assert.match(sharedVersions.react, /^19\./);
        assert.match(sharedVersions['react-dom'], /^19\./);
        assert.match(sharedVersions['react/jsx-runtime'], /^19\./);
        assert.match(sharedVersions['@mui/material'], /^9\./);
    });

    it('does not ship the incompatible React 18 JSX runtime internals', () => {
        const javascript = fs
            .readdirSync(path.join(widgetDirectory, 'assets'))
            .filter(file => file.endsWith('.js'))
            .map(file => fs.readFileSync(path.join(widgetDirectory, 'assets', file), 'utf8'))
            .join('\n');
        assert.doesNotMatch(javascript, /ReactCurrentOwner/);
        assert.doesNotMatch(javascript, /Symbol\.for\(["']react\.element["']\)/);
    });
});
