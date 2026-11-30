// Homebridge plugin for Home Connect home appliances
// Copyright © 2019-2026 Alexander Thoukydides

import { Characteristic, HAPStatus, Perms, Service } from 'homebridge';

import { ApplianceBase, OnSetHandler } from './appliance-generic.js';
import { DishwasherPresentation } from './config-types.js';
import { OperationStateKey } from './homeconnect-device.js';
import { assertIsDefined, Constructor } from './utils.js';

// HomeKit presentation and state of the active program
export interface ActiveProgramState {
    active: boolean;
    inUse:  boolean;
    status: boolean;
    fault:  boolean;
}

export function activeProgramPresentation(allowValve: boolean, configured?: DishwasherPresentation): DishwasherPresentation {
    return allowValve && configured === 'valve' ? 'valve' : 'switch';
}

export function activeProgramState(
    disconnected: boolean,
    isOperationState: (...states: OperationStateKey[]) => boolean,
    presentation: DishwasherPresentation = 'switch'
): ActiveProgramState {
    return {
        active: !disconnected && (isOperationState('DelayedStart', 'Run', 'Aborting')
            || (presentation === 'valve' && isOperationState('Pause', 'ActionRequired'))),
        inUse:  !disconnected && isOperationState('Run'),
        status: !disconnected && isOperationState('Inactive', 'Ready', 'DelayedStart', 'Run', 'Finished'),
        fault:   disconnected || isOperationState('Error')
    };
}

export interface ActiveProgramControl {
    readonly activeService?: Service;
    setActiveProgramControl(handler: OnSetHandler<boolean>): void;
}

// Add operation state to an accessory
export function HasActive<TBase extends Constructor<ApplianceBase>>(Base: TBase, allowValve = false) {
    return class HasActive extends Base {

        // Accessory services
        readonly activeService?: Service;
        readonly activePresentation: DishwasherPresentation;

        // Mixin constructor
        constructor(...args: any[]) {
            super(...args as ConstructorParameters<TBase>);

            // Only appliance classes that explicitly opt in may use a Valve
            this.activePresentation = activeProgramPresentation(allowValve, this.config.dishwasherPresentation);

            // Check whether an active program service should be supported
            const serviceName = this.activePresentation === 'valve' ? 'Valve' : 'Switch';
            if (!this.hasOptionalFeature(serviceName, 'Active Program')) return;

            // Create the configured service for the active program
            const serviceConstructor = this.activePresentation === 'valve' ? this.Service.Valve : this.Service.Switch;
            this.activeService = this.makeService(serviceConstructor, 'Active Program', 'active');

            // Make the control characteristic read-only unless programs can be controlled
            this.getActiveCharacteristic()
                .setProps({perms: [Perms.PAIRED_READ, Perms.NOTIFY]});

            // Add additional status characteristics
            if (this.activePresentation === 'valve') {
                this.activeService.getCharacteristic(this.Characteristic.InUse);
                this.activeService.updateCharacteristic(
                    this.Characteristic.ValveType, this.Characteristic.ValveType.GENERIC_VALVE);
            } else {
                this.activeService.addOptionalCharacteristic(this.Characteristic.StatusActive);
                this.activeService.getCharacteristic(this.Characteristic.StatusActive);
            }
            this.activeService.addOptionalCharacteristic(this.Characteristic.StatusFault);
            this.activeService.getCharacteristic(this.Characteristic.StatusFault);

            // Update the status
            const updateHK = this.makeSerialised<boolean>(ended => { this.updateActiveHK(ended); }, false);
            this.device.on('BSH.Common.Status.OperationState', () => updateHK(false));
            this.device.on('connected',                        () => updateHK());
            if (this.activePresentation === 'valve') {
                this.device.on('BSH.Common.Event.ProgramFinished', () => updateHK(true));
                this.device.on('BSH.Common.Event.ProgramAborted',  () => updateHK(true));
            }
        }

        // Deferred update of HomeKit state from Home Connect events
        updateActiveHK(programEnded = false): void {
            // Map the connection status and OperationState to the individual characteristics
            const disconnected = !this.device.getItem('connected');
            const state = activeProgramState(disconnected, (...states) => programEnded
                ? states.includes('Finished') : this.device.isOperationState(...states), this.activePresentation);

            // Update the characteristics
            const { NO_FAULT, GENERAL_FAULT } = this.Characteristic.StatusFault;
            assertIsDefined(this.activeService);
            this.updateActiveCharacteristic(state.active);
            if (this.activePresentation === 'valve') {
                const { IN_USE, NOT_IN_USE } = this.Characteristic.InUse;
                this.activeService.updateCharacteristic(this.Characteristic.InUse, state.inUse ? IN_USE : NOT_IN_USE);
            } else {
                this.activeService.updateCharacteristic(this.Characteristic.StatusActive, state.status);
            }
            this.activeService.updateCharacteristic(this.Characteristic.StatusFault, state.fault ? GENERAL_FAULT : NO_FAULT);

            // Log the status
            const operationState = (this.device.getItem('BSH.Common.Status.OperationState') ?? '')
                .replace(/^.*\./, '');
            this.log.info((state.active ? 'Active' : 'Inactive')
                        + (state.status ? '' : ', attention required')
                        + (state.fault ? ', in error state' : '')
                        + (disconnected ? ' (disconnected)' : ` (${operationState})`));
        }

        // Get the presentation-specific control characteristic
        getActiveCharacteristic(): Characteristic {
            assertIsDefined(this.activeService);
            const characteristic = this.activePresentation === 'valve'
                ? this.Characteristic.Active : this.Characteristic.On;
            return this.activeService.getCharacteristic(characteristic);
        }

        // Update the presentation-specific control characteristic
        updateActiveCharacteristic(active: boolean): void {
            const characteristic = this.getActiveCharacteristic();
            if (this.activePresentation === 'valve') {
                const { ACTIVE, INACTIVE } = this.Characteristic.Active;
                characteristic.updateValue(active ? ACTIVE : INACTIVE);
            } else {
                characteristic.updateValue(active);
            }
        }

        // Make the active program controllable without exposing its presentation to HasPrograms
        setActiveProgramControl(handler: OnSetHandler<boolean>): void {
            const characteristic = this.getActiveCharacteristic();
            if (this.activePresentation === 'valve' && this.config.dishwasherValveReadOnly) {
                characteristic.setProps({ perms: [Perms.PAIRED_READ, Perms.NOTIFY] });
                characteristic.onSet(() => {
                    throw new this.platform.hb.hap.HapStatusError(HAPStatus.READ_ONLY_CHARACTERISTIC);
                });
                return;
            }
            characteristic.setProps({ perms: [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.NOTIFY] });
            if (this.activePresentation === 'valve') {
                const { ACTIVE } = this.Characteristic.Active;
                this.onSetNumber(characteristic, value => handler(value === ACTIVE));
            } else {
                this.onSetBoolean(characteristic, handler);
            }
        }
    };
}
