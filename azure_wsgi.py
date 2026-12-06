"""Optional WSGI entry point for the Azure image with Application Insights."""

import os

from azure.monitor.opentelemetry import configure_azure_monitor
from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor

# Initialize inside each Gunicorn worker, before importing the Flask application.
# The Azure distro instruments Flask and psycopg2. The game uses psycopg 3.
os.environ.setdefault('OTEL_EXPERIMENTAL_RESOURCE_DETECTORS', 'azure_app_service')
configure_azure_monitor(sampling_ratio=0.1)
PsycopgInstrumentor().instrument(capture_parameters=False)

from server import app
