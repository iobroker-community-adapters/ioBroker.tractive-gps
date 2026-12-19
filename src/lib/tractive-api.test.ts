import type { AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';

import { TractiveAPI } from './tractive-api';

type TractiveAPIConstructor = ConstructorParameters<typeof TractiveAPI>;

function createLogger(): ioBroker.Logger {
    return {
        debug: sinon.stub(),
        error: sinon.stub(),
        info: sinon.stub(),
        level: 'info',
        silly: sinon.stub(),
        warn: sinon.stub(),
    } as unknown as ioBroker.Logger;
}

function response<T>(config: InternalAxiosRequestConfig, data: T): AxiosResponse<T> {
    return {
        config,
        data,
        headers: {},
        status: 200,
        statusText: 'OK',
    } as AxiosResponse<T>;
}

function createClient(
    adapter: NonNullable<AxiosRequestConfig['adapter']>,
    options: {
        delay?: (milliseconds: number) => Promise<void>;
        reverseGeocoding?: boolean;
        writeFileAsync?: NonNullable<TractiveAPIConstructor[4]>['writeFileAsync'];
        fileNamespace?: string;
    } = {},
): TractiveAPI {
    const httpClient = axios.create({ adapter });
    const getObject = (() => Promise.resolve(null)) as TractiveAPIConstructor[1];
    const setState = (() => Promise.resolve(undefined)) as unknown as TractiveAPIConstructor[2];
    const extendObject = (() => Promise.resolve(undefined)) as unknown as TractiveAPIConstructor[3];

    return new TractiveAPI(createLogger(), getObject, setState, extendObject, {
        httpClient,
        random: () => 0,
        requestIntervalMs: 0,
        retryDelaysMs: [0],
        delay: options.delay ?? (() => Promise.resolve()),
        reverseGeocoding: options.reverseGeocoding,
        writeFileAsync: options.writeFileAsync,
        fileNamespace: options.fileNamespace,
    });
}

function httpError(
    config: InternalAxiosRequestConfig,
    status: number,
    headers: Record<string, string> = {},
): AxiosError {
    const axiosResponse = response(config, {});
    axiosResponse.status = status;
    axiosResponse.statusText = String(status);
    axiosResponse.headers = new AxiosHeaders(headers);
    return new AxiosError(`HTTP ${status}`, 'ERR_BAD_RESPONSE', config, undefined, axiosResponse);
}

describe('TractiveAPI authentication', () => {
    it('sends credentials in the JSON body and keeps tokens in memory', async () => {
        const requests: AxiosRequestConfig[] = [];
        const client = createClient(config => {
            requests.push(config);
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/user/test-user/trackers') {
                return Promise.resolve(response(config, []));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getAllTrackers()).success).to.equal(true);

        expect(requests[0].url).to.equal('/auth/token');
        expect(requests[0].url).not.to.contain('user@example.invalid');
        expect(JSON.parse(String(requests[0].data))).to.deep.equal({
            grant_type: 'tractive',
            platform_email: 'user@example.invalid',
            platform_token: 'test-password',
        });
        expect(requests[1].headers?.Authorization).to.equal('Bearer test-token');
        expect(requests[1].headers?.['X-Tractive-User']).to.equal('test-user');
    });

    it('shares one refresh between concurrent requests', async () => {
        let authRequests = 0;
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                authRequests += 1;
                return Promise.resolve(
                    response(config, {
                        access_token: `test-token-${authRequests}`,
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/user/test-user/trackers') {
                return Promise.resolve(response(config, []));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        if (!client.auth) {
            throw new Error('Test setup failed to authenticate');
        }
        client.auth.expires_at = 0;

        const results = await Promise.all([client.getAllTrackers(), client.getAllTrackers()]);

        expect(results.every(result => result.success)).to.equal(true);
        expect(authRequests).to.equal(2);
    });

    it('refreshes once and replays a request after HTTP 401', async () => {
        let authRequests = 0;
        let trackerRequests = 0;
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                authRequests += 1;
                return Promise.resolve(
                    response(config, {
                        access_token: `test-token-${authRequests}`,
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/user/test-user/trackers') {
                trackerRequests += 1;
                if (trackerRequests === 1) {
                    return Promise.reject(httpError(config, 401));
                }
                return Promise.resolve(response(config, []));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getAllTrackers()).success).to.equal(true);
        expect(authRequests).to.equal(2);
        expect(trackerRequests).to.equal(2);
    });

    it('honors Retry-After without exposing the request URL', async () => {
        const waits: number[] = [];
        let trackerRequests = 0;
        const client = createClient(
            config => {
                if (config.url === '/auth/token') {
                    return Promise.resolve(
                        response(config, {
                            access_token: 'test-token',
                            expires_at: Math.floor(Date.now() / 1000) + 3600,
                            user_id: 'test-user',
                        }),
                    );
                }
                if (config.url === '/user/test-user/trackers') {
                    trackerRequests += 1;
                    if (trackerRequests === 1) {
                        return Promise.reject(httpError(config, 429, { 'retry-after': '2' }));
                    }
                    return Promise.resolve(response(config, []));
                }
                return Promise.reject(new Error('Unexpected test request'));
            },
            {
                delay: milliseconds => {
                    waits.push(milliseconds);
                    return Promise.resolve();
                },
            },
        );

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getAllTrackers()).success).to.equal(true);
        expect(waits[0]).to.equal(2000);
        expect(trackerRequests).to.equal(2);
    });

    it('reuses the resolved address while tracker coordinates are unchanged', async () => {
        let positionRequests = 0;
        let addressRequests = 0;
        const client = createClient(
            config => {
                if (config.url === '/auth/token') {
                    return Promise.resolve(
                        response(config, {
                            access_token: 'test-token',
                            expires_at: Math.floor(Date.now() / 1000) + 3600,
                            user_id: 'test-user',
                        }),
                    );
                }
                if (config.url === '/device_pos_report/tracker-1') {
                    positionRequests += 1;
                    return Promise.resolve(response(config, { latlong: [48.1, 13.4] }));
                }
                if (config.url === '/platform/geo/address/location') {
                    addressRequests += 1;
                    return Promise.resolve(
                        response(config, {
                            street: 'Street',
                            house_number: '1',
                            zip_code: '1234',
                            city: 'City',
                            country: 'AT',
                            full_address: 'Street 1, 1234 City',
                        }),
                    );
                }
                return Promise.reject(new Error('Unexpected test request'));
            },
            { reverseGeocoding: true },
        );

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getTrackerLocation('tracker-1')).success).to.equal(true);
        expect((await client.getTrackerLocation('tracker-1')).success).to.equal(true);
        expect(positionRequests).to.equal(2);
        expect(addressRequests).to.equal(1);
    });

    it('treats a missing tracker position as valid without warning', async () => {
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/device_pos_report/tracker-1') {
                return Promise.resolve(response(config, { latlong: null }));
            }
            if (config.url === '/device_pos_report/tracker-2') {
                return Promise.resolve(response(config, null));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getTrackerLocation('tracker-1')).success).to.equal(true);
        expect(await client.getTrackerLocation('tracker-2')).to.deep.equal({ success: true, data: {} });
        expect((client.log.warn as sinon.SinonStub).called).to.equal(false);
    });

    it('warns only once per tracker about repeatedly invalid positions', async () => {
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/device_pos_report/tracker-1') {
                return Promise.resolve(response(config, { latlong: 'invalid' }));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        for (let poll = 0; poll < 3; poll++) {
            expect((await client.getTrackerLocation('tracker-1')).success).to.equal(false);
        }
        expect((client.log.warn as sinon.SinonStub).callCount).to.equal(1);
        expect((client.log.debug as sinon.SinonStub).callCount).to.equal(2);
    });

    it('treats an empty hardware report as valid without warning', async () => {
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/device_hw_report/tracker-1') {
                return Promise.resolve(response(config, null));
            }
            if (config.url === '/device_hw_report/tracker-2') {
                return Promise.resolve(response(config, ''));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect(await client.getTrackerHardware('tracker-1')).to.deep.equal({ success: true, data: {} });
        expect(await client.getTrackerHardware('tracker-2')).to.deep.equal({ success: true, data: {} });
        expect((client.log.warn as sinon.SinonStub).called).to.equal(false);
    });

    it('warns only once per tracker about repeatedly invalid hardware reports', async () => {
        let hardwareReport: unknown = ['invalid'];
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            if (config.url === '/device_hw_report/tracker-1') {
                return Promise.resolve(response(config, hardwareReport));
            }
            return Promise.reject(new Error('Unexpected test request'));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        for (let poll = 0; poll < 3; poll++) {
            expect((await client.getTrackerHardware('tracker-1')).success).to.equal(false);
        }
        expect((client.log.warn as sinon.SinonStub).callCount).to.equal(1);

        // A valid report resets the warning, so the next invalid one is reported again
        hardwareReport = { battery_level: 50 };
        expect((await client.getTrackerHardware('tracker-1')).success).to.equal(true);
        hardwareReport = ['invalid'];
        expect((await client.getTrackerHardware('tracker-1')).success).to.equal(false);
        expect((client.log.warn as sinon.SinonStub).callCount).to.equal(2);
    });

    it('uses the documented GET command endpoints with encoded tracker IDs', async () => {
        const requests: AxiosRequestConfig[] = [];
        const client = createClient(config => {
            requests.push(config);
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            return Promise.resolve(response(config, {}));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        await client.setLiveTracking('tracker/id', true);
        await client.setLed('tracker/id', false);
        await client.setBuzzer('tracker/id', true);

        expect(requests.slice(1).map(request => [request.method, request.url])).to.deep.equal([
            ['get', '/tracker/tracker%2Fid/command/live_tracking/on'],
            ['get', '/tracker/tracker%2Fid/command/led_control/off'],
            ['get', '/tracker/tracker%2Fid/command/buzzer_control/on'],
        ]);
    });

    it('retrieves complete pet details from the trackable-object endpoint', async () => {
        const requests: AxiosRequestConfig[] = [];
        const client = createClient(config => {
            requests.push(config);
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            return Promise.resolve(response(config, { _id: 'pet/id', details: { name: 'Bärli' } }));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getPet('pet/id')).success).to.equal(true);
        expect(requests[1].url).to.equal('/trackable_object/pet%2Fid');
    });

    it('retrieves account, subscription, and share resources', async () => {
        const requests: AxiosRequestConfig[] = [];
        const client = createClient(config => {
            requests.push(config);
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test/user',
                    }),
                );
            }
            if (config.url?.endsWith('/subscriptions') || config.url?.endsWith('/shares')) {
                return Promise.resolve(response(config, []));
            }
            return Promise.resolve(response(config, { _id: 'resource-1' }));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect((await client.getAccount()).success).to.equal(true);
        expect((await client.getSubscriptions()).success).to.equal(true);
        expect((await client.getSubscription('subscription/id')).success).to.equal(true);
        expect((await client.getShares()).success).to.equal(true);
        expect(requests.slice(1).map(request => request.url)).to.deep.equal([
            '/user/test%2Fuser',
            '/user/test%2Fuser/subscriptions',
            '/subscription/subscription%2Fid',
            '/user/test%2Fuser/shares',
        ]);
    });

    it('builds the public Tractive CDN profile-picture URL', () => {
        const client = createClient(config => Promise.resolve(response(config, {})));
        expect(client.getProfilePictureUrl('image/id')).to.equal(
            'https://cdn.tractive.com/3/media/resource/image%2Fid.jpg',
        );
    });

    it('stores CDN profile pictures locally with an ioBroker file URL', async () => {
        const requests: AxiosRequestConfig[] = [];
        const writeFileAsync = sinon.stub().resolves(undefined);
        const client = createClient(
            config => {
                requests.push(config);
                return Promise.resolve(response(config, Buffer.from([0xff, 0xd8, 0xff, 0x00])));
            },
            { writeFileAsync, fileNamespace: 'tractive-gps.0.images' },
        );
        client.auth = { access_token: 'private-token', expires_at: 1_900_000_000, user_id: 'user-1' };

        const pictureUrl = await client.getProfilePictureUrl('image/id');

        expect(pictureUrl).to.equal('../tractive-gps.0.images/profile-images/image_id.jpg');
        expect(requests[0].url).to.equal('https://cdn.tractive.com/3/media/resource/image%2Fid.jpg');
        expect(requests[0].headers?.Authorization).to.equal(undefined);
        expect(writeFileAsync.calledOnce).to.equal(true);
        expect(writeFileAsync.firstCall.args.slice(0, 2)).to.deep.equal([
            'tractive-gps.0.images',
            'profile-images/image_id.jpg',
        ]);
    });

    it('resolves pet image references through the v3 bulk endpoint', async () => {
        const requests: AxiosRequestConfig[] = [];
        const client = createClient(config => {
            requests.push(config);
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            return Promise.resolve(
                response(config, [{ _id: 'image-1', _type: 'image', url: 'https://example.invalid/pet.jpg' }]),
            );
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        const result = await client.getImage('image-1');
        expect(result.success && result.data.url).to.equal('https://example.invalid/pet.jpg');
        expect(requests[1].url).to.equal('https://graph.tractive.com/3/bulk');
        expect(JSON.parse(String(requests[1].data))).to.deep.equal([{ _id: 'image-1', _type: 'image' }]);
    });

    it('rejects malformed endpoint data at the API boundary', async () => {
        const client = createClient(config => {
            if (config.url === '/auth/token') {
                return Promise.resolve(
                    response(config, {
                        access_token: 'test-token',
                        expires_at: Math.floor(Date.now() / 1000) + 3600,
                        user_id: 'test-user',
                    }),
                );
            }
            return Promise.resolve(response(config, ['not-an-object']));
        });

        expect(await client.initialize('user@example.invalid', 'test-password')).to.equal(true);
        expect(await client.getAllTrackers()).to.deep.equal({
            success: false,
            error: 'Invalid tracker list response',
        });
    });
});
