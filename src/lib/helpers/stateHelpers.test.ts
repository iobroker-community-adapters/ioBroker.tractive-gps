import assert from 'node:assert/strict';
import sinon from 'sinon';

import type { StateDeps, TrackerStateModel } from './stateHelpers';
import { writeApiData, writeTrackerStates } from './stateHelpers';

function tracker(capabilities: readonly string[]): TrackerStateModel {
    return {
        id: 'tracker-1',
        name: 'Tracker',
        capabilities,
        stale: false,
    };
}

describe('tracker state model', () => {
    it('creates command states only for reported device capabilities', async () => {
        const objects = new Map<string, ioBroker.PartialObject>();
        const deps: StateDeps = {
            extendObjectAsync: sinon.stub().callsFake((id: string, object: ioBroker.PartialObject) => {
                objects.set(id, object);
                return Promise.resolve(undefined);
            }) as StateDeps['extendObjectAsync'],
            setState: sinon.stub().resolves(undefined) as StateDeps['setState'],
        };

        await writeTrackerStates(deps, tracker(['LT', 'BUZZER']));

        assert.equal(objects.has('trackers.tracker-1.commands.liveTracking'), true);
        assert.equal(objects.has('trackers.tracker-1.commands.buzzer'), true);
        assert.equal(objects.has('trackers.tracker-1.commands.led'), false);
        const common = objects.get('trackers.tracker-1.commands.liveTracking')?.common as
            ioBroker.StateCommon | undefined;
        assert.equal(common?.write, true);
    });

    it('writes selected values without expanding array items', async () => {
        const states = new Map<string, ioBroker.StateValue>();
        const objects = new Map<string, ioBroker.PartialObject>();
        const deps: StateDeps = {
            extendObjectAsync: sinon.stub().callsFake((id: string, object: ioBroker.PartialObject) => {
                objects.set(id, object);
                return Promise.resolve(undefined);
            }) as StateDeps['extendObjectAsync'],
            setState: sinon.stub().callsFake((id: string, value: ioBroker.StateValue) => {
                states.set(id, value);
                return Promise.resolve(undefined);
            }) as StateDeps['setState'],
        };

        await writeApiData(
            deps,
            { account: { email: 'local@example' }, subscriptions: { sub1: { services: ['CARE'] } } },
            { complete: true },
        );

        assert.equal(states.get('account.email'), 'local@example');
        assert.equal(states.get('subscriptions.sub1.services'), '["CARE"]');
        assert.equal(states.has('subscriptions.sub1.servicesItems.0'), false);
        assert.equal(String(states.get('info.currentApi')), '{"complete":true}');
    });

    it('does not recreate the removed legacy tracker hierarchy', async () => {
        const written = new Map<string, ioBroker.StateValue>();
        const existing = new Set(['tracker-1.device_hw_report.battery_level']);
        const deps: StateDeps = {
            extendObjectAsync: sinon.stub().resolves(undefined) as StateDeps['extendObjectAsync'],
            getObjectAsync: id =>
                Promise.resolve(
                    existing.has(id) ? ({ type: 'state', common: {}, native: {} } as ioBroker.StateObject) : null,
                ),
            setState: sinon.stub().callsFake((id: string, value: ioBroker.StateValue) => {
                written.set(id, value);
                return Promise.resolve(undefined);
            }) as StateDeps['setState'],
        };

        await writeTrackerStates(deps, { ...tracker([]), batteryLevel: 42 });

        assert.equal(written.has('tracker-1.device_hw_report.battery_level'), false);
        assert.equal(written.has('tracker-1.device_pos_report.latitude'), false);
    });
});
