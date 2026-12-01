import type { IncidentRow } from '@/lib/status';

/** Single source of truth for incident wording (used by the list and the table). */
export const INCIDENT_KIND: Record<IncidentRow['kind'], { down: string; up: string }> = {
  node_offline: { down: 'Node offline', up: 'Node recovered' },
  service_down: { down: 'Service unavailable', up: 'Service recovered' },
  prometheus_unavailable: { down: 'Prometheus unavailable', up: 'Prometheus recovered' },
  metrics_failure: { down: 'Metrics collection failure', up: 'Metrics collection recovered' },
};
