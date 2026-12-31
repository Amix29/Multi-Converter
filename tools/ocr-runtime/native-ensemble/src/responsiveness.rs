//! Request Windows' latency-sensitive scheduling hint only for active, plugged-in
//! work. No changes to the power plan, core affinity, or process priority.
//! https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-setprocessinformation
use windows_sys::Win32::System::{
    Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
    Threading::{
        GetCurrentProcess, GetProcessInformation,
        PROCESS_POWER_THROTTLING_CURRENT_VERSION as VERSION,
        PROCESS_POWER_THROTTLING_EXECUTION_SPEED as SPEED, PROCESS_POWER_THROTTLING_STATE as State,
        ProcessPowerThrottling, SetProcessInformation,
    },
};

fn request(ac: u8, saver: u8, previous: State) -> Option<State> {
    // Respect explicit process policies, Energy Saver, and unknown AC status.
    if ac != 1 || saver != 0 || previous.ControlMask & SPEED != 0 {
        return None;
    }
    Some(State {
        Version: VERSION,
        ControlMask: previous.ControlMask | SPEED,
        StateMask: previous.StateMask & previous.ControlMask & !SPEED,
    })
}

fn apply(state: &State) -> bool {
    // SAFETY: this is a synchronous, current-process call on a live Win32 struct.
    unsafe {
        SetProcessInformation(
            GetCurrentProcess(),
            ProcessPowerThrottling,
            std::ptr::from_ref(state).cast(),
            size_of::<State>() as u32,
        ) != 0
    }
}

pub(super) struct Active(State);

/// The CLI executes exactly one job at a time. Make the hint best-effort,
/// and restore Windows' original policy even if a job fails.
pub(super) fn active() -> Option<Active> {
    let mut power = SYSTEM_POWER_STATUS::default();
    let mut old = State {
        Version: VERSION,
        ..Default::default()
    };
    // SAFETY: both buffers are initialized output structs with Win32 layout.
    unsafe {
        if GetSystemPowerStatus(&mut power) == 0
            || GetProcessInformation(
                GetCurrentProcess(),
                ProcessPowerThrottling,
                std::ptr::from_mut(&mut old).cast(),
                size_of::<State>() as u32,
            ) == 0
        {
            return None;
        }
    }
    let hint = request(power.ACLineStatus, power.SystemStatusFlag, old)?;
    old.StateMask &= old.ControlMask;
    apply(&hint).then(|| Active(old))
}

impl Drop for Active {
    fn drop(&mut self) {
        apply(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_plugged_in_and_system_managed() {
        let auto = State {
            Version: VERSION,
            ControlMask: 0,
            StateMask: 0,
        };
        for (ac, saver) in [(0, 0), (255, 0), (1, 1)] {
            assert!(request(ac, saver, auto).is_none());
        }
        let hint = request(1, 0, auto).unwrap();
        assert_eq!((hint.ControlMask, hint.StateMask), (SPEED, 0));
        for mode in [0, SPEED] {
            assert!(
                request(
                    1,
                    0,
                    State {
                        ControlMask: SPEED,
                        StateMask: mode,
                        ..auto
                    }
                )
                .is_none()
            );
        }
        let separate = State {
            ControlMask: 4,
            StateMask: 4,
            ..auto
        };
        let hint = request(1, 0, separate).unwrap();
        assert_eq!((hint.ControlMask, hint.StateMask), (4 | SPEED, 4));
    }
}
