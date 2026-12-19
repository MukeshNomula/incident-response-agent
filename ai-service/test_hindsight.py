
from hindsight_client import Hindsight

BANK_ID = "incident-response-agent-tests"

client = Hindsight(
    base_url="http://127.0.0.1:8888",
    timeout=60.0
)

try:
    print("Testing local Hindsight connection...")

    client.retain(
        bank_id=BANK_ID,
        content=(
            "TEST RECORD: IncidentAI local Hindsight integration test. "
            "This is test data, not a verified production resolution."
        ),
        context="IncidentAI integration test"
    )

    print("Test memory submitted.")

    result = client.recall(
        bank_id=BANK_ID,
        query="IncidentAI local Hindsight integration test"
    )

    print("Retrieved memories:", len(result.results))

    for memory in result.results:
        print("-", memory.text)

    print("HINDSIGHT TEST COMPLETED")

except Exception as error:
    print("HINDSIGHT TEST FAILED:")
    print(str(error))

finally:
    client.close()
