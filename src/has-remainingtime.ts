// Homebridge plugin for Home Connect home appliances
// Copyright © 2019-2026 Alexander Thoukydides

import { Perms, Service } from 'homebridge';

import { ApplianceBase } from './appliance-generic.js';
import { Constructor, assertIsDefined, formatSeconds } from './utils.js';

// Maximum remaining program duration (Home Connect documentation specifies 38340 seconds)
const MAX_DELAY_DURATION     = 86340; // (seconds)
const MAX_PROGRAM_DURATION   = 86340; // (seconds)
const MAX_REMAINING_DURATION = MAX_DELAY_DURATION + MAX_PROGRAM_DURATION;

// Program phase used to determine the time remaining
type RemainingTimeState = 'idle' | 'delayed start' | 'active';

// Add remaining program time to an accessory
export function HasRemainingTime<TBase extends Constructor<ApplianceBase & { activeService?: Service }>>(Base: TBase) {
    return class HasRemainingTime extends Base {

        // Mixin constructor
        constructor(...args: any[]) {
            super(...args as ConstructorParameters<TBase>);

            // Remaining duration only supported if the active program service is enabled
            if (!this.activeService) return;

            // Add a progress position
            this.activeService.addOptionalCharacteristic(this.Characteristic.RemainingDuration);
            this.activeService.getCharacteristic(this.Characteristic.RemainingDuration)
                .setProps({ maxValue: MAX_REMAINING_DURATION });

            // Give HomeKit a countdown duration for a program-controlled Valve.
            // The appliance determines the duration, so it cannot be edited in HomeKit.
            if (this.activeService.UUID === this.Service.Valve.UUID) {
                this.activeService.getCharacteristic(this.Characteristic.SetDuration)
                    .setProps({ maxValue: MAX_REMAINING_DURATION, perms: [Perms.PAIRED_READ, Perms.NOTIFY] })
                    .updateValue(0);
            }

            // Update the status
            const updateHK = this.makeSerialised<RemainingTimeState>(value => { this.updateRemainingTimeHK(value); }, 'idle');
            this.device.on('BSH.Common.Option.StartInRelative',      () => updateHK());
            this.device.on('BSH.Common.Option.RemainingProgramTime', () => updateHK());
            this.device.on('BSH.Common.Event.ProgramFinished',       () => updateHK('idle'));
            this.device.on('BSH.Common.Event.ProgramAborted',        () => updateHK('idle'));
            this.device.on('BSH.Common.Status.OperationState',       () =>
                updateHK(this.device.isOperationState('DelayedStart') ? 'delayed start'
                         : (!this.device.isOperationState('Inactive', 'Ready', 'Finished') ? 'active' : 'idle')));
        }

        // Deferred update of HomeKit state from Home Connect events
        updateRemainingTimeHK(state: RemainingTimeState): void {
            // Determine the remaining duration
            const timeDelay     = this.device.getItem('BSH.Common.Option.StartInRelative')      ?? 0;
            const timeRemaining = this.device.getItem('BSH.Common.Option.RemainingProgramTime') ?? 0;
            let remainingDuration = 0, description;
            switch (state) {
            case 'delayed start':
                remainingDuration = timeDelay + timeRemaining;
                description = `Program will start in ${formatSeconds(timeDelay)}`
                            + ` (total ${formatSeconds(remainingDuration)} remaining)`;
                break;
            case 'active':
                remainingDuration = timeRemaining;
                description = `Program has ${formatSeconds(remainingDuration)} remaining`;
                break;
            default:
                description = 'No program running';
                break;
            }

            // Ignore invalid estimates and keep Valve values within the advertised range.
            assertIsDefined(this.activeService);
            if (this.activeService.UUID === this.Service.Valve.UUID) {
                remainingDuration = Number.isFinite(remainingDuration)
                    ? Math.max(0, Math.min(MAX_REMAINING_DURATION, Math.round(remainingDuration))) : 0;
                const duration = this.activeService.getCharacteristic(this.Characteristic.SetDuration);
                // Keep the countdown baseline as time elapses, extending it if the appliance revises its estimate.
                const seconds = state === 'idle' ? 0 : Math.max(Number(duration.value), remainingDuration);
                if (seconds !== duration.value) duration.updateValue(seconds);
            }
            const prevRemainingDuration = this.activeService.getCharacteristic(this.Characteristic.RemainingDuration).value;
            if (remainingDuration !== prevRemainingDuration) {
                this.log.info(description);
                this.activeService.updateCharacteristic(this.Characteristic.RemainingDuration, remainingDuration);
            }
        }
    };
}
