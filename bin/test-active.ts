// Homebridge plugin for Home Connect home appliances
// Copyright © 2026 Alexander Thoukydides

/* eslint-disable @typescript-eslint/explicit-function-return-type,
                  @typescript-eslint/no-explicit-any,
                  @typescript-eslint/no-unsafe-argument,
                  @typescript-eslint/no-unsafe-assignment,
                  @typescript-eslint/no-unsafe-call,
                  @typescript-eslint/no-unsafe-member-access */

import assert from 'node:assert/strict';

import { Accessory, Characteristic, HapStatusError, Perms, Service, uuid } from '@homebridge/hap-nodejs';

import { HasActive, activeProgramPresentation, activeProgramState } from '../src/has-active.js';
import { HasRemainingTime } from '../src/has-remainingtime.js';
import { ConfigSchema } from '../src/homebridge-ui/schema.js';
import { SchemaAppliance } from '../src/homebridge-ui/schema-data.js';
import { checkers } from '../src/ti/config-types.js';
import { ApplianceConfig } from '../src/config-types.js';
import { Serialised, SerialisedOperation } from '../src/serialised.js';

// Minimal appliance base used to exercise the HasActive mixin with real HAP services
class TestApplianceBase {
    readonly Service = Service;
    readonly Characteristic = Characteristic;
    readonly platform = { hb: { hap: { HapStatusError } } };
    readonly accessory = new Accessory('Test Appliance', uuid.generate(String(Math.random())));
    readonly log = { info: (_message: string): void => undefined };
    readonly config: ApplianceConfig;
    readonly events = new Map<string, (() => unknown)[]>();
    readonly items: Record<string, number> = {};
    readonly device: {
        operationState: string;
        connected: boolean;
        getItem: (key: string) => boolean | string | number | undefined;
        isOperationState: (...states: string[]) => boolean;
        on: (_event: string, _handler: () => unknown) => void;
    };

    constructor(config: ApplianceConfig = {}) {
        this.config = config;
        this.device = {
            operationState: 'Ready',
            connected:      true,
            getItem:        key => key === 'connected' ? this.device.connected
                : key === 'BSH.Common.Status.OperationState'
                    ? `BSH.Common.EnumType.OperationState.${this.device.operationState}` : this.items[key],
            isOperationState: (...states) => states.includes(this.device.operationState),
            on:             (event, handler) => {
                this.events.set(event, [...(this.events.get(event) ?? []), handler]);
            }
        };
    }

    hasOptionalFeature(_service: string, _name: string): boolean { return true; }

    makeService(serviceConstructor: any, suffix: string, subtype: string): Service {
        return this.accessory.addService(serviceConstructor, suffix, subtype);
    }

    makeSerialised<Value>(operation: SerialisedOperation<Value>, defaultValue?: Value) {
        const serialised = new Serialised(this.log as any, operation, defaultValue as Value);
        return (value?: Value) => serialised.trigger(value);
    }

    async emit(event: string): Promise<void> {
        await Promise.all((this.events.get(event) ?? []).map(handler => handler()));
    }

    onSetBoolean(characteristic: Characteristic, handler: (value: boolean) => unknown): Characteristic {
        return characteristic.onSet(value => handler(value as boolean));
    }

    onSetNumber(characteristic: Characteristic, handler: (value: number) => unknown): Characteristic {
        return characteristic.onSet(value => handler(value as number));
    }
}

function makeActive(allowValve: boolean, dishwasherPresentation?: 'switch' | 'valve', readOnly = false): any {
    const ActiveAppliance = HasActive(TestApplianceBase as any, allowValve);
    const TimedActiveAppliance = HasRemainingTime(ActiveAppliance);
    return new TimedActiveAppliance({ dishwasherPresentation, dishwasherValveReadOnly: readOnly });
}

function testPresentationSelection(): void {
    assert.equal(activeProgramPresentation(false, undefined), 'switch');
    assert.equal(activeProgramPresentation(true, undefined), 'switch');
    assert.equal(activeProgramPresentation(false, 'valve'), 'switch');
    assert.equal(activeProgramPresentation(true, 'valve'), 'valve');

    assert.ok(makeActive(false, 'valve').activeService instanceof Service.Switch);
    assert.ok(makeActive(true).activeService instanceof Service.Switch);
    assert.ok(makeActive(true, 'valve').activeService instanceof Service.Valve);
}

async function testValveService(): Promise<void> {
    const appliance = makeActive(true, 'valve');
    const service = appliance.activeService as Service;
    const active = service.getCharacteristic(Characteristic.Active);

    assert.equal(service.getCharacteristic(Characteristic.ValveType).value, Characteristic.ValveType.GENERIC_VALVE);
    assert.equal(service.testCharacteristic(Characteristic.RemainingDuration), true);
    assert.equal(active.props.perms.includes(Perms.PAIRED_WRITE), false);

    appliance.device.operationState = 'DelayedStart';
    appliance.updateActiveHK();
    assert.equal(active.value, Characteristic.Active.ACTIVE);
    assert.equal(service.getCharacteristic(Characteristic.InUse).value, Characteristic.InUse.NOT_IN_USE);

    appliance.device.operationState = 'Run';
    appliance.updateActiveHK();
    assert.equal(service.getCharacteristic(Characteristic.InUse).value, Characteristic.InUse.IN_USE);

    let requested: boolean | undefined;
    appliance.setActiveProgramControl((value: boolean) => { requested = value; });
    assert.equal(active.props.perms.includes(Perms.PAIRED_WRITE), true);
    await active.handleSetRequest(Characteristic.Active.INACTIVE);
    assert.equal(requested, false);
    await active.handleSetRequest(Characteristic.Active.ACTIVE);
    assert.equal(requested, true);
}

function testValveDuration(): void {
    const appliance = makeActive(true, 'valve');
    const service = appliance.activeService as Service;
    const duration = service.getCharacteristic(Characteristic.SetDuration);
    let remaining = 2580;
    appliance.device.getItem = (key: string) => key === 'BSH.Common.Option.RemainingProgramTime' ? remaining : 0;

    appliance.updateRemainingTimeHK('active');
    assert.equal(duration.value, 2580);
    assert.equal(service.getCharacteristic(Characteristic.RemainingDuration).value, 2580);
    remaining = 2520;
    appliance.updateRemainingTimeHK('active');
    assert.equal(duration.value, 2580);
    assert.equal(service.getCharacteristic(Characteristic.RemainingDuration).value, 2520);
    remaining = 3000;
    appliance.updateRemainingTimeHK('active');
    assert.equal(duration.value, 3000);
    assert.equal(duration.props.perms.includes(Perms.PAIRED_WRITE), false);

    appliance.updateRemainingTimeHK('idle');
    assert.equal(duration.value, 0);
    assert.equal(service.getCharacteristic(Characteristic.RemainingDuration).value, 0);
    remaining = 600;
    appliance.updateRemainingTimeHK('active');
    assert.equal(duration.value, 600);

    assert.equal(makeActive(true).activeService.testCharacteristic(Characteristic.SetDuration), false);
    assert.equal(makeActive(false, 'valve').activeService.testCharacteristic(Characteristic.SetDuration), false);
}

async function testReadOnlyValve(): Promise<void> {
    const appliance = makeActive(true, 'valve', true);
    let requests = 0;
    appliance.setActiveProgramControl(() => { requests++; });
    const active = appliance.getActiveCharacteristic() as Characteristic;
    assert.equal(active.props.perms.includes(Perms.PAIRED_WRITE), false);
    await assert.rejects(active.handleSetRequest(1));
    await assert.rejects(active.handleSetRequest(0));
    assert.equal(requests, 0);
    appliance.device.operationState = 'Run';
    await appliance.emit('BSH.Common.Status.OperationState');
    assert.equal(active.value, 1);

    for (const [allowValve, presentation] of [[true, 'switch'], [false, 'valve']] as const) {
        const other = makeActive(allowValve, presentation, true);
        other.setActiveProgramControl(() => { requests++; });
        assert.equal(other.getActiveCharacteristic().props.perms.includes(Perms.PAIRED_WRITE), true);
        await other.getActiveCharacteristic().handleSetRequest(true);
    }
    assert.equal(requests, 2);
}

async function testValveLifecycle(): Promise<void> {
    const appliance = makeActive(true, 'valve');
    const service = appliance.activeService as Service;
    const value = (type: typeof Characteristic.Active) => service.getCharacteristic(type).value;
    const operation = async (state: string) => {
        appliance.device.operationState = state;
        await appliance.emit('BSH.Common.Status.OperationState');
    };
    appliance.items['BSH.Common.Option.RemainingProgramTime'] = 1200;
    appliance.items['BSH.Common.Option.StartInRelative'] = 600;
    await operation('DelayedStart');
    assert.equal(value(Characteristic.Active), 1);
    assert.equal(value(Characteristic.InUse), 0);
    assert.equal(value(Characteristic.RemainingDuration), 1800);
    await operation('Run');
    assert.equal(value(Characteristic.InUse), 1);
    assert.equal(value(Characteristic.RemainingDuration), 1200);
    for (const paused of ['Pause', 'ActionRequired']) {
        await operation(paused);
        assert.equal(value(Characteristic.Active), 1);
        assert.equal(value(Characteristic.InUse), 0);
        assert.equal(value(Characteristic.RemainingDuration), 1200);
    }
    await operation('Run');
    assert.equal(value(Characteristic.InUse), 1);
    appliance.device.connected = false;
    await appliance.emit('connected');
    assert.equal(value(Characteristic.StatusFault), 1);
    assert.equal(value(Characteristic.InUse), 0);
    appliance.device.connected = true;
    await appliance.emit('connected');
    assert.equal(value(Characteristic.InUse), 1);
    assert.equal(value(Characteristic.StatusFault), 0);
    await operation('Error');
    assert.equal(value(Characteristic.StatusFault), 1);

    for (const event of ['ProgramFinished', 'ProgramAborted']) {
        await operation('Run');
        await appliance.emit(`BSH.Common.Event.${event}`);
        assert.equal(value(Characteristic.Active), 0);
        assert.equal(value(Characteristic.InUse), 0);
        assert.equal(value(Characteristic.RemainingDuration), 0);
        assert.equal(value(Characteristic.SetDuration), 0);
        await appliance.emit('BSH.Common.Option.RemainingProgramTime');
        assert.equal(value(Characteristic.RemainingDuration), 0);
        await appliance.emit('connected');
        assert.equal(value(Characteristic.Active), 0);
    }
    await operation('Run');
    assert.equal(value(Characteristic.Active), 1);
    assert.equal(value(Characteristic.RemainingDuration), 1200);
    await operation('Finished');
    assert.equal(value(Characteristic.Active), 0);
    assert.equal(value(Characteristic.RemainingDuration), 0);

    for (const estimate of [NaN, Infinity, -60, 42.7, 999999]) {
        appliance.items['BSH.Common.Option.RemainingProgramTime'] = estimate;
        await operation('Run');
        const expected = Number.isFinite(estimate) ? Math.max(0, Math.min(172680, Math.round(estimate))) : 0;
        assert.equal(value(Characteristic.RemainingDuration), expected);
    }
}

function testCachedServiceMigration(): void {
    const accessory = new Accessory('Cached Dishwasher', uuid.generate('Cached Dishwasher'));
    const cachedSwitch = accessory.addService(Service.Switch, 'Active Program', 'active');
    assert.equal(accessory.getServiceById(Service.Valve, 'active'), undefined);

    const valve = accessory.addService(Service.Valve, 'Active Program', 'active');
    assert.notEqual(valve.UUID, cachedSwitch.UUID);
    accessory.removeService(cachedSwitch);
    assert.equal(accessory.getServiceById(Service.Switch, 'active'), undefined);
    assert.equal(accessory.getServiceById(Service.Valve, 'active'), valve);
}

function testOperationStateMapping(): void {
    const state = (operationState: string, disconnected = false) =>
        activeProgramState(disconnected, (...states) => states.includes(operationState as any));

    assert.deepEqual(state('Ready'),        { active: false, inUse: false, status: true,  fault: false });
    assert.deepEqual(state('DelayedStart'), { active: true,  inUse: false, status: true,  fault: false });
    assert.deepEqual(state('Run'),          { active: true,  inUse: true,  status: true,  fault: false });
    assert.deepEqual(state('Pause'),        { active: false, inUse: false, status: false, fault: false });
    assert.deepEqual(state('Error'),        { active: false, inUse: false, status: false, fault: true  });
    assert.deepEqual(state('Run', true),    { active: false, inUse: false, status: false, fault: true  });
}

function testConfiguration(): void {
    assert.equal(checkers.ConfigAppliances.test({ dishwasher: {} }), true);
    assert.equal(checkers.ConfigAppliances.test({ dishwasher: { dishwasherPresentation: 'switch' }}), true);
    assert.equal(checkers.ConfigAppliances.test({ dishwasher: { dishwasherPresentation: 'valve' }}), true);
    assert.equal(checkers.ConfigAppliances.test({ dishwasher: { dishwasherPresentation: 'faucet' }}), false);
    assert.equal(checkers.ConfigAppliances.test({ dishwasher: { dishwasherValveReadOnly: true }}), true);
    assert.equal(checkers.ConfigAppliances.test({ dishwasher: { dishwasherValveReadOnly: 'true' }}), false);

    const appliance = (type: string): SchemaAppliance => ({
        brand:      'Test',
        connected:  true,
        enumber:    'TEST/01',
        haId:       'TEST-01',
        name:       `Test ${type}`,
        type,
        vib:        'TEST',
        programs:   [],
        features:   []
    });
    const schema = Object.create(ConfigSchema.prototype) as ConfigSchema;
    const dishwasher = schema.getSchemaFragmentDishwasherPresentation(appliance('Dishwasher'));
    const oven = schema.getSchemaFragmentDishwasherPresentation(appliance('Oven'));
    const presentation = dishwasher.schema.dishwasherPresentation;
    assert.ok(presentation);
    assert.deepEqual(presentation.enum, ['switch', 'valve']);
    assert.equal(presentation.default, 'switch');
    assert.equal(dishwasher.schema.dishwasherValveReadOnly.default, false);
    assert.deepEqual(oven, { schema: {}, form: [] });
}

await testValveService();
await testReadOnlyValve();
await testValveLifecycle();
testValveDuration();
testPresentationSelection();
testOperationStateMapping();
testCachedServiceMigration();
testConfiguration();
console.log('🟢 Active Program presentation tests successful');
