package sbxstore

// Status constants for sandbox lifecycle.
const (
	StatusCreating = "creating"
	StatusRunning  = "running"
	StatusDegraded = "degraded"
	StatusPausing  = "pausing"
	StatusPaused   = "paused"
	StatusResuming = "resuming"
	StatusRecovering = "recovering"
	StatusDeleting = "deleting"
	StatusOffline  = "offline"
)

// ValidTransition checks whether a status transition is allowed.
func ValidTransition(from, to string) bool {
	switch from {
	case StatusCreating:
		return to == StatusRunning || to == StatusDegraded || to == StatusDeleting
	case StatusRunning:
		return to == StatusPausing || to == StatusDeleting || to == StatusOffline || to == StatusDegraded || to == StatusRecovering
	case StatusDegraded:
		return to == StatusRecovering || to == StatusRunning || to == StatusPaused || to == StatusDeleting
	case StatusPausing:
		return to == StatusPaused
	case StatusPaused:
		return to == StatusResuming || to == StatusRecovering || to == StatusDeleting
	case StatusResuming:
		return to == StatusRunning || to == StatusDegraded || to == StatusRecovering
	case StatusRecovering:
		return to == StatusRunning || to == StatusDegraded || to == StatusPaused || to == StatusDeleting
	case StatusOffline:
		return to == StatusRunning || to == StatusDegraded || to == StatusDeleting
	default:
		return false
	}
}
