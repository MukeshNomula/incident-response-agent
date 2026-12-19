
import os
import json
import re
import secrets
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel, Field
from groq import Groq, APIError
from hindsight_client import Hindsight

# Load environment variables from this file's directory
load_dotenv(Path(__file__).with_name(".env"))

# Configuration
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_MODEL = "openai/gpt-oss-20b"

HINDSIGHT_URL = os.getenv(
    "HINDSIGHT_BASE_URL",
    "http://127.0.0.1:8888"
)

HINDSIGHT_BANK_ID = os.getenv(
    "HINDSIGHT_BANK_ID",
    "incident-response-agent"
)

# Shared secret used only for gateway-to-AI-service communication
HINDSIGHT_SYNC_SECRET = os.getenv("HINDSIGHT_SYNC_SECRET")

app = FastAPI(
    title="AI Incident Response Agent",
    description="AI-powered incident investigation with authenticated Hindsight memory",
    version="2.1.0"
)

# Initialize clients
groq_client = Groq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None

hindsight_client = Hindsight(
    base_url=HINDSIGHT_URL,
    timeout=60.0
)


# -------------------------
# REQUEST MODELS
# -------------------------

class IncidentRequest(BaseModel):
    incident: str = Field(min_length=1, max_length=10000)
    service: str = Field(min_length=1, max_length=200)
    severity: str = Field(min_length=1, max_length=50)


class VerifiedResolutionRequest(BaseModel):
    incidentId: str = Field(min_length=1, max_length=100)
    service: str = Field(min_length=1, max_length=200)
    severity: str = Field(min_length=1, max_length=50)
    description: str = Field(min_length=1, max_length=10000)
    analysis: dict | None = None
    verified: bool
    verifiedBy: str = Field(min_length=1, max_length=200)
    verificationNote: str = Field(min_length=1, max_length=5000)
    verifiedAt: str = Field(min_length=1, max_length=100)


# -------------------------
# SECURITY HELPERS
# -------------------------

def verify_gateway_secret(provided_secret: str | None):
    """Allow only requests authenticated with the gateway secret."""

    if not HINDSIGHT_SYNC_SECRET:
        raise HTTPException(
            status_code=503,
            detail="Gateway authentication is not configured."
        )

    if (
        not provided_secret
        or not secrets.compare_digest(
            provided_secret,
            HINDSIGHT_SYNC_SECRET
        )
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid internal service authentication."
        )


def redact_sensitive_information(text: str) -> str:
    """Redact common secrets before sending text to memory."""

    patterns = [
        r"(?i)(api[_-]?key\s*[:=]\s*)\S+",
        r"(?i)(password\s*[:=]\s*)\S+",
        r"(?i)(secret\s*[:=]\s*)\S+",
        r"(?i)(token\s*[:=]\s*)\S+",
        r"(?i)Bearer\s+\S+",
        r"\bsk-[A-Za-z0-9_-]+",
        r"\bgsk_[A-Za-z0-9_-]+",
    ]

    cleaned = text

    for pattern in patterns:
        cleaned = re.sub(
            pattern,
            lambda match: (
                (match.group(1) if match.lastindex else "")
                + "[REDACTED]"
            ),
            cleaned
        )

    return cleaned


# -------------------------
# HINDSIGHT MEMORY HELPERS
# -------------------------

def recall_memories(query: str):
    """Retrieve relevant historical memories."""

    result = hindsight_client.recall(
        bank_id=HINDSIGHT_BANK_ID,
        query=redact_sensitive_information(query)
    )

    memories = []

    for memory in result.results[:5]:
        memories.append(memory.text)

    return memories


def store_verified_resolution(data: VerifiedResolutionRequest):
    """Store a gateway-authenticated Engineer verification record."""

    safe_description = redact_sensitive_information(
        data.description
    )

    safe_note = redact_sensitive_information(
        data.verificationNote
    )

    content = f"""
VERIFIED INCIDENT POSTMORTEM

Incident ID: {data.incidentId}
Service: {data.service}
Severity: {data.severity}

Original incident:
{safe_description}

AI analysis (supporting context only):
{json.dumps(data.analysis, ensure_ascii=False) if data.analysis else "Not available"}

Engineer-verified resolution note:
{safe_note}

Verified by: {data.verifiedBy}
Verified at: {data.verifiedAt}

Verification status: VERIFIED BY AUTHENTICATED ENGINEER

This record was submitted through the authenticated incident response gateway.
AI-generated hypotheses are not confirmed facts.
"""

    return hindsight_client.retain(
        bank_id=HINDSIGHT_BANK_ID,
        content=content
    )


# -------------------------
# HEALTH ENDPOINTS
# -------------------------

@app.get("/")
def home():
    return {
        "message": "AI Incident Response Agent is running!",
        "version": "2.1.0"
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "service": "ai-service",
        "groq_configured": bool(GROQ_API_KEY),
        "hindsight_configured": True,
        "hindsight_bank": HINDSIGHT_BANK_ID,
        "gateway_auth_configured": bool(HINDSIGHT_SYNC_SECRET)
    }


# -------------------------
# INCIDENT ANALYSIS
# -------------------------

@app.post("/analyze")
def analyze_incident(data: IncidentRequest):

    if not data.incident.strip():
        raise HTTPException(
            status_code=400,
            detail="Incident description is required"
        )

    if not groq_client:
        raise HTTPException(
            status_code=503,
            detail="Groq API key is not configured"
        )

    # Step 1: Retrieve historical memories
    memories = []
    memory_status = "unavailable"

    memory_query = (
        f"Service: {data.service}. "
        f"Severity: {data.severity}. "
        f"Incident: {data.incident}"
    )

    try:
        memories = recall_memories(memory_query)
        memory_status = "connected"

    except Exception as error:
        print("Hindsight recall error:", str(error))
        memory_status = "recall_failed"

    # Step 2: Prepare historical context
    if memories:
        memory_context = "\n\n".join(
            f"Historical memory {index + 1}:\n{memory}"
            for index, memory in enumerate(memories)
        )
    else:
        memory_context = (
            "No relevant historical memories were retrieved."
        )

    # Step 3: Ask Groq to investigate
    try:
        completion = groq_client.chat.completions.create(
            model=GROQ_MODEL,
            messages=[
                {
                    "role": "system",
                    "content": """
You are IncidentAI, an engineering incident investigation assistant.

Analyze the supplied incident and return valid JSON containing:
- summary
- possible_causes (array)
- recommended_checks (array)
- risk_assessment
- next_steps (array)
- verification_required (boolean)

You may receive historical incident memories.

Rules:
1. Treat possible causes as hypotheses, not confirmed facts.
2. Historical memories are supporting context, not proof.
3. Do not assume an old resolution applies to a new incident.
4. Do not invent logs, measurements or evidence.
5. Recommend safe diagnostic checks.
6. Never claim that you fixed an incident.
7. Do not recommend destructive production actions.
8. Require human verification before remediation.
9. Explain when historical memories are relevant.
10. Return only valid JSON.
"""
                },
                {
                    "role": "user",
                    "content": f"""
CURRENT INCIDENT

Service: {data.service}
Severity: {data.severity}
Incident details:
{redact_sensitive_information(data.incident)}

RETRIEVED HINDSIGHT MEMORIES

{memory_context}

Analyze the current incident using the available information.
Return only a valid JSON object.
"""
                }
            ],
            temperature=0.2,
            response_format={"type": "json_object"}
        )

        content = completion.choices[0].message.content
        analysis = json.loads(content)

        return {
            "status": "success",
            "service": data.service,
            "severity": data.severity,
            "incident": data.incident,
            "analysis": analysis,
            "ai_provider": "Groq",
            "model": completion.model,
            "memory_status": memory_status,
            "memories_retrieved": len(memories),
            "historical_memories": memories
        }

    except json.JSONDecodeError:
        raise HTTPException(
            status_code=502,
            detail="AI returned an invalid JSON response"
        )

    except APIError as error:
        print("Groq API error:", str(error))
        raise HTTPException(
            status_code=502,
            detail="Groq API request failed. Check server logs."
        )

    except Exception as error:
        print("Unexpected analysis error:", str(error))
        raise HTTPException(
            status_code=500,
            detail="Incident analysis failed."
        )


# -------------------------
# AUTHENTICATED VERIFIED RESOLUTION
# -------------------------

@app.post("/resolve")
def resolve_incident(
    data: VerifiedResolutionRequest,
    x_internal_api_key: str | None = Header(
        default=None,
        alias="X-Internal-API-Key"
    )
):
    # Authenticate the gateway before accepting resolution data.
    verify_gateway_secret(x_internal_api_key)

    if not data.verified:
        raise HTTPException(
            status_code=400,
            detail="Engineer verification is required."
        )

    if not data.verificationNote.strip():
        raise HTTPException(
            status_code=400,
            detail="Engineer verification note is required."
        )

    try:
        store_verified_resolution(data)

        return {
            "status": "success",
            "message": "Verified incident postmortem stored.",
            "incidentId": data.incidentId,
            "memory_status": "stored",
            "memory_bank": HINDSIGHT_BANK_ID
        }

    except Exception as error:
        print("Hindsight storage error:", str(error))

        raise HTTPException(
            status_code=502,
            detail="Could not store the verified postmortem."
        )
