import { expect } from 'chai';
import sinon from 'sinon';

import type { ITractiveApiEndpoints } from './dataAggregation';
import { updateAllData, updateTrackersOnly } from './dataAggregation';

describe('data aggregation migration', () => {
    it('uses the API pet profile and exposes nested activity values', async () => {
        const objects = new Map<string, ioBroker.PartialObject>();
        const states = new Map<string, ioBroker.StateValue>();
        const api: ITractiveApiEndpoints = {
            auth: null,
            log: { warn: sinon.stub() } as unknown as ioBroker.Logger,
            extendObjectAsync: sinon.stub().callsFake((id: string, object: ioBroker.PartialObject) => {
                objects.set(id, object);
                return Promise.resolve(undefined);
            }) as ITractiveApiEndpoints['extendObjectAsync'],
            setState: sinon.stub().callsFake((id: string, value: ioBroker.StateValue) => {
                states.set(id, value);
                return Promise.resolve(undefined);
            }) as ITractiveApiEndpoints['setState'],
            getObjectAsync: sinon.stub().callsFake((id: string) => Promise.resolve(objects.get(id) as ioBroker.Object)),
            getAccount: () => Promise.resolve({ success: true, data: { _id: 'account-1' } }),
            getSubscriptions: () => Promise.resolve({ success: true, data: [] }),
            getSubscription: () => Promise.resolve({ success: false, error: 'not called' }),
            getShares: () => Promise.resolve({ success: true, data: [] }),
            getProfilePictureUrl: id => `../tractive-gps.0.images/profile-images/${id}.jpg`,
            getPets: () => Promise.resolve({ success: true, data: [{ _id: 'pet-1' }] }),
            getPet: () =>
                Promise.resolve({
                    success: true,
                    data: {
                        _id: 'pet-1',
                        details: {
                            name: 'Bärli',
                            pet_type: 'CAT',
                            weight: 4900,
                            profile_picture_id: 'image-1',
                            activity_settings: {
                                daily_goal: 1000,
                                daily_distance_goal: 2500,
                            },
                        },
                    },
                }),
            getImage: () =>
                Promise.resolve({
                    success: true,
                    data: { _id: 'image-1', details: { files: { original: { path: '/pet/image-1.jpg' } } } },
                }),
            getAllTrackers: () => Promise.resolve({ success: true, data: [] }),
            getTracker: () => Promise.resolve({ success: false, error: 'not called' }),
            getTrackerLocation: () => Promise.resolve({ success: false, error: 'not called' }),
            getTrackerHardware: () => Promise.resolve({ success: false, error: 'not called' }),
        };

        expect(await updateAllData(api)).to.deep.equal({ success: true, data: true });
        expect(objects.get('pets.pet-1')?.common?.name).to.equal('Bärli');
        expect(states.get('pets.pet-1.info.name')).to.equal('Bärli');
        expect(states.get('pets.pet-1.activity.dailyGoal')).to.equal(1000);
        expect(states.get('pets.pet-1.activity.dailyDistanceGoal')).to.equal(2500);
        expect(states.get('pets.pet-1.info.weight')).to.equal(4.9);
        expect(states.get('pets.pet-1.media.localProfilePictureUrl')).to.equal(
            '../tractive-gps.0.images/profile-images/image-1.jpg',
        );
    });

    it('marks retained tracker devices as missing when the account no longer returns them', async () => {
        const setState = sinon.stub().resolves(undefined);
        const api: ITractiveApiEndpoints = {
            auth: null,
            log: { warn: sinon.stub() } as unknown as ioBroker.Logger,
            extendObjectAsync: sinon.stub().resolves(undefined) as ITractiveApiEndpoints['extendObjectAsync'],
            setState: setState as ITractiveApiEndpoints['setState'],
            getObjectAsync: sinon.stub().resolves(null),
            getAccount: () => Promise.resolve({ success: true, data: {} }),
            getSubscriptions: () => Promise.resolve({ success: true, data: [] }),
            getSubscription: () => Promise.resolve({ success: false, error: 'not called' }),
            getShares: () => Promise.resolve({ success: true, data: [] }),
            getProfilePictureUrl: id => id,
            getDevicesAsync: () =>
                Promise.resolve([
                    {
                        _id: 'system.adapter.tractive-gps.0.trackers.retained-tracker',
                        type: 'device',
                        common: { name: 'Retained tracker' },
                        native: {},
                    },
                ]),
            getPets: () => Promise.resolve({ success: true, data: [] }),
            getPet: () => Promise.resolve({ success: false, error: 'not called' }),
            getImage: () => Promise.resolve({ success: false, error: 'not called' }),
            getAllTrackers: () => Promise.resolve({ success: true, data: [] }),
            getTracker: () => Promise.resolve({ success: false, error: 'not called' }),
            getTrackerLocation: () => Promise.resolve({ success: false, error: 'not called' }),
            getTrackerHardware: () => Promise.resolve({ success: false, error: 'not called' }),
        };

        const result = await updateAllData(api);

        expect(result).to.deep.equal({ success: true, data: true });
        expect(setState.calledWithExactly('trackers.retained-tracker.status.missing', true, true)).to.equal(true);
    });

    it('writes sensor, home status, and distance from the ioBroker system position', async () => {
        const states = new Map<string, ioBroker.StateValue>();
        const api: ITractiveApiEndpoints = {
            auth: { user_id: 'user-1', expires_at: 1_900_000_000 },
            log: { warn: sinon.stub() } as unknown as ioBroker.Logger,
            extendObjectAsync: sinon.stub().resolves(undefined) as ITractiveApiEndpoints['extendObjectAsync'],
            setState: sinon.stub().callsFake((id: string, value: ioBroker.StateValue) => {
                states.set(id, value);
                return Promise.resolve(undefined);
            }) as ITractiveApiEndpoints['setState'],
            getObjectAsync: sinon.stub().resolves(null),
            getForeignObjectAsync: () =>
                Promise.resolve({
                    _id: 'system.config',
                    type: 'config',
                    common: { name: 'System configuration', latitude: 48.2, longitude: 13.4 },
                    native: {},
                } as ioBroker.Object),
            getAccount: () => Promise.resolve({ success: true, data: { _id: 'user-1', email: 'local@example' } }),
            getSubscriptions: () => Promise.resolve({ success: true, data: [{ _id: 'sub-1' }] }),
            getSubscription: () =>
                Promise.resolve({ success: true, data: { _id: 'sub-1', plan_type_used: 'premium' } }),
            getShares: () => Promise.resolve({ success: true, data: [{ _id: 'share-1' }] }),
            getProfilePictureUrl: id => id,
            getPets: () => Promise.resolve({ success: true, data: [] }),
            getPet: () => Promise.resolve({ success: false, error: 'not called' }),
            getImage: () => Promise.resolve({ success: false, error: 'not called' }),
            getAllTrackers: () => Promise.resolve({ success: true, data: [{ _id: 'tracker-1' }] }),
            getTracker: () =>
                Promise.resolve({
                    success: true,
                    data: {
                        _id: 'tracker-1',
                        state: 'OPERATIONAL',
                        state_reason: 'POWER_SAVING',
                        charging_state: 'NOT_CHARGING',
                        capabilities: ['LT'],
                    },
                }),
            getTrackerLocation: () =>
                Promise.resolve({
                    success: true,
                    data: {
                        latlong: [48.21, 13.4],
                        sensor_used: 'KNOWN_WIFI',
                        time: 1_787_500_000,
                        speed: 0.2,
                        altitude: 465,
                    },
                }),
            getTrackerHardware: () => Promise.resolve({ success: true, data: { battery_level: 95 } }),
        };

        expect((await updateAllData(api)).success).to.equal(true);
        expect(states.get('trackers.tracker-1.location.sensorUsed')).to.equal('KNOWN_WIFI');
        expect(states.get('trackers.tracker-1.status.home')).to.equal(true);
        expect(states.get('trackers.tracker-1.location.distance')).to.be.closeTo(1112, 2);
        expect(states.get('trackers.tracker-1.status.state')).to.equal('OPERATIONAL');
        expect(states.get('trackers.tracker-1.status.stateReason')).to.equal('POWER_SAVING');
        expect(states.get('trackers.tracker-1.hardware.batteryLevel')).to.equal(95);
        expect(states.get('trackers.tracker-1.hardware.chargingState')).to.equal('NOT_CHARGING');
        expect(states.get('trackers.tracker-1.location.speed')).to.equal(0.2);
        expect(states.get('trackers.tracker-1.location.altitude')).to.equal(465);
        expect(states.has('trackers.tracker-1.location.latlong')).to.equal(false);
        expect(states.has('trackers.tracker-1.status.connectionType')).to.equal(false);
        expect(states.has('api.data.account.email')).to.equal(false);
        expect(states.has('tracker-1.device_pos_report.sensor_used')).to.equal(false);
        expect(states.get('account.email')).to.equal('local@example');
        expect(states.get('subscriptions.sub-1.planType')).to.equal('premium');
        expect(states.has('shares.share-1._id')).to.equal(false);
        expect(String(states.get('info.currentApi'))).to.contain('local@example');
        expect(String(states.get('info.currentApi'))).not.to.contain('access_token');
    });

    it('does not refetch static pet, image, tracker detail, or hardware data during frequent polls', async () => {
        const getPets = sinon.stub().resolves({ success: true, data: [{ _id: 'pet-1' }] });
        const getPet = sinon.stub().resolves({
            success: true,
            data: {
                _id: 'pet-1',
                details: { name: 'Bärli', device_id: 'tracker-1', profile_picture_id: 'image-1' },
            },
        });
        const getImage = sinon.stub().resolves({ success: true, data: {} });
        const getAllTrackers = sinon.stub().resolves({ success: true, data: [{ _id: 'tracker-1', name: 'Tracker' }] });
        const getTracker = sinon.stub().resolves({
            success: true,
            data: { _id: 'tracker-1', name: 'Tracker', capabilities: ['LT'] },
        });
        const getTrackerLocation = sinon.stub().resolves({
            success: true,
            data: { latlong: [48.1, 13.4], time: 1_787_500_000 },
        });
        const getTrackerHardware = sinon.stub().resolves({
            success: true,
            data: { battery_level: 95, time: 1_787_500_000 },
        });
        const api: ITractiveApiEndpoints = {
            auth: null,
            log: { warn: sinon.stub() } as unknown as ioBroker.Logger,
            extendObjectAsync: sinon.stub().resolves(undefined) as ITractiveApiEndpoints['extendObjectAsync'],
            setState: sinon.stub().resolves(undefined) as ITractiveApiEndpoints['setState'],
            getObjectAsync: sinon.stub().resolves(null),
            getAccount: () => Promise.resolve({ success: true, data: {} }),
            getSubscriptions: () => Promise.resolve({ success: true, data: [] }),
            getSubscription: () => Promise.resolve({ success: false, error: 'not called' }),
            getShares: () => Promise.resolve({ success: true, data: [] }),
            getProfilePictureUrl: id => id,
            getPets,
            getPet,
            getImage,
            getAllTrackers,
            getTracker,
            getTrackerLocation,
            getTrackerHardware,
        };

        expect((await updateAllData(api)).success).to.equal(true);
        expect((await updateTrackersOnly(api)).success).to.equal(true);

        expect(getPets.callCount).to.equal(1);
        expect(getPet.callCount).to.equal(1);
        expect(getImage.callCount).to.equal(0);
        expect(getTracker.callCount).to.equal(1);
        expect(getTrackerHardware.callCount).to.equal(1);
        expect(getAllTrackers.callCount).to.equal(2);
        expect(getTrackerLocation.callCount).to.equal(2);

        const afterHardwareInterval = Date.now() + 15 * 60 * 1000;
        const now = sinon.stub(Date, 'now').returns(afterHardwareInterval);
        try {
            expect((await updateTrackersOnly(api)).success).to.equal(true);
        } finally {
            now.restore();
        }

        expect(getPets.callCount).to.equal(1);
        expect(getPet.callCount).to.equal(1);
        expect(getImage.callCount).to.equal(0);
        expect(getTracker.callCount).to.equal(1);
        expect(getTrackerHardware.callCount).to.equal(2);
        expect(getAllTrackers.callCount).to.equal(3);
        expect(getTrackerLocation.callCount).to.equal(3);
    });

    it('skips location requests for trackers without an active subscription', async () => {
        const states = new Map<string, ioBroker.StateValue>();
        const log = { warn: sinon.stub(), info: sinon.stub(), debug: sinon.stub() };
        const getTrackerLocation = sinon.stub().resolves({ success: false, error: 'not called' });
        const api: ITractiveApiEndpoints = {
            auth: null,
            log: log as unknown as ioBroker.Logger,
            extendObjectAsync: sinon.stub().resolves(undefined) as ITractiveApiEndpoints['extendObjectAsync'],
            setState: sinon.stub().callsFake((id: string, value: ioBroker.StateValue) => {
                states.set(id, value);
                return Promise.resolve(undefined);
            }) as ITractiveApiEndpoints['setState'],
            getObjectAsync: sinon.stub().resolves(null),
            getAccount: () => Promise.resolve({ success: true, data: {} }),
            getSubscriptions: () => Promise.resolve({ success: true, data: [] }),
            getSubscription: () => Promise.resolve({ success: false, error: 'not called' }),
            getShares: () => Promise.resolve({ success: true, data: [] }),
            getProfilePictureUrl: id => id,
            getPets: () => Promise.resolve({ success: true, data: [] }),
            getPet: () => Promise.resolve({ success: false, error: 'not called' }),
            getImage: () => Promise.resolve({ success: false, error: 'not called' }),
            getAllTrackers: () => Promise.resolve({ success: true, data: [{ _id: 'tracker-1' }] }),
            getTracker: () => Promise.resolve({ success: true, data: { _id: 'tracker-1', state: 'NO_SUBSCRIPTION' } }),
            getTrackerLocation,
            getTrackerHardware: () => Promise.resolve({ success: true, data: { battery_level: 80 } }),
        };

        expect((await updateAllData(api)).success).to.equal(true);
        expect((await updateTrackersOnly(api)).success).to.equal(true);

        expect(getTrackerLocation.called).to.equal(false);
        expect(log.warn.called).to.equal(false);
        expect(log.info.callCount).to.equal(1);
        expect(log.debug.callCount).to.equal(1);
        expect(states.get('trackers.tracker-1.status.state')).to.equal('NO_SUBSCRIPTION');
        expect(states.get('trackers.tracker-1.hardware.batteryLevel')).to.equal(80);
    });

    it('keeps the last known hardware values when the hardware report is empty', async () => {
        const states = new Map<string, ioBroker.StateValue>();
        const log = { warn: sinon.stub(), info: sinon.stub(), debug: sinon.stub() };
        const getTrackerHardware = sinon.stub().resolves({ success: true, data: { battery_level: 80 } });
        const api: ITractiveApiEndpoints = {
            auth: null,
            log: log as unknown as ioBroker.Logger,
            extendObjectAsync: sinon.stub().resolves(undefined) as ITractiveApiEndpoints['extendObjectAsync'],
            setState: sinon.stub().callsFake((id: string, value: ioBroker.StateValue) => {
                states.set(id, value);
                return Promise.resolve(undefined);
            }) as ITractiveApiEndpoints['setState'],
            getObjectAsync: sinon.stub().resolves(null),
            getAccount: () => Promise.resolve({ success: true, data: {} }),
            getSubscriptions: () => Promise.resolve({ success: true, data: [] }),
            getSubscription: () => Promise.resolve({ success: false, error: 'not called' }),
            getShares: () => Promise.resolve({ success: true, data: [] }),
            getProfilePictureUrl: id => id,
            getPets: () => Promise.resolve({ success: true, data: [] }),
            getPet: () => Promise.resolve({ success: false, error: 'not called' }),
            getImage: () => Promise.resolve({ success: false, error: 'not called' }),
            getAllTrackers: () => Promise.resolve({ success: true, data: [{ _id: 'tracker-1' }] }),
            getTracker: () => Promise.resolve({ success: true, data: { _id: 'tracker-1', state: 'OPERATIONAL' } }),
            getTrackerLocation: () => Promise.resolve({ success: true, data: {} }),
            getTrackerHardware,
        };

        expect((await updateAllData(api)).success).to.equal(true);
        expect(states.get('trackers.tracker-1.hardware.batteryLevel')).to.equal(80);

        // Power saving mode: Tractive answers without a hardware report
        getTrackerHardware.resolves({ success: true, data: {} });
        states.clear();
        expect((await updateAllData(api)).success).to.equal(true);

        expect(getTrackerHardware.callCount).to.equal(2);
        expect(states.get('trackers.tracker-1.hardware.batteryLevel')).to.equal(80);
        expect(log.warn.called).to.equal(false);
    });
});
