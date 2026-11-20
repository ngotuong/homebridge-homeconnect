// Homebridge plugin for Home Connect home appliances
// Copyright © 2026 Alexander Thoukydides

/* eslint-disable @typescript-eslint/explicit-function-return-type,
                  @typescript-eslint/no-explicit-any,
                  @typescript-eslint/no-unsafe-argument,
                  @typescript-eslint/no-unsafe-assignment,
                  @typescript-eslint/no-unsafe-call,
                  @typescript-eslint/no-unsafe-member-access */

import assert from 'node:assert/strict';

import { Accessory, Characteristic, Perms, Service, uuid } from '@homebridge/hap-nodejs';

import { HasActive, activeProgramPresentation, activeProgramState } from '../src/has-active.js';
import { HasRemainingTime } from '../src/has-remainingtime.js';
import { ConfigSchema } from '../src/homebridge-ui/schema.js';
import { SchemaAppliance } from '../src/homebridge-ui/schema-data.js';
import { checkers } from '../src/ti/config-types.js';

// Minimal appliance base used to exercise the HasActive mixin with real HAP services
class TestApplianceBase {
    readonly Service = Service;
    readonly Characteristic = Characteristic;
    readonly accessory = new Accessory('Test Appliance', uuid.generate(String(Math.random())));
    readonly log = { info: (_message: string): void => undefined };
    readonly config: { dishwasherPresentation?: 'switch' | 'valve' };
    readonly device: {
        operationState: string;
        connected: boolean;
        getItem: (key: string) => boolean | string;
        isOperationState: (...states: string[]) => boolean;
        on: (_event: string, _handler: () => unknown) => void;
    };

    constructor(config: { dishwasherPresentation?: 'switch' | 'valve' } = {}) {
        this.config = config;
        this.device = {
            operationState: 'Ready',
            connected:      true,
            getItem:        key => key === 'connected' ? this.device.connected
                : `BSH.Common.EnumType.OperationState.${this.device.operationState}`,
            isOperationState: (...states) => states.includes(this.device.operationState),
            on:             () => undefined
        };
    }

    hasOptionalFeature(_service: string, _name: string): boolean { return true; }

    makeService(serviceConstructor: any, suffix: string, subtype: string): Service {
        return this.accessory.addService(serviceConstructor, suffix, subtype);
    }

    makeSerialised(operation: () => void): () => void { return operation; }

    onSetBoolean(characteristic: Characteristic, handler: (value: boolean) => unknown): Characteristic {
        return characteristic.onSet(value => handler(value as boolean));
    }

    onSetNumber(characteristic: Characteristic, handler: (value: number) => unknown): Characteristic {
        return characteristic.onSet(value => handler(value as number));
    }
}

function makeActive(allowValve: boolean, dishwasherPresentation?: 'switch' | 'valve'): any {
    const ActiveAppliance = HasActive(TestApplianceBase as any, allowValve);
    const TimedActiveAppliance = HasRemainingTime(ActiveAppliance);
    return new TimedActiveAppliance({ dishwasherPresentation });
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
    assert.deepEqual(oven, { schema: {}, form: [] });
}

await testValveService();
testPresentationSelection();
testOperationStateMapping();
testCachedServiceMigration();
testConfiguration();
console.log('🟢 Active Program presentation tests successful');
