
require("dotenv").config();

const bcrypt = require("bcryptjs");
const readline = require("readline");

const {
  createUser,
  countUsers
} = require("../database/db");

if (countUsers() > 0) {
  console.error("Setup blocked: A user account already exists.");
  process.exit(1);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(question) {
  return new Promise(resolve => {
    rl.question(question, answer => resolve(answer.trim()));
  });
}

function askPassword(question) {
  return new Promise(resolve => {
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;

    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let password = "";

    function onData(char) {
      if (char === "\u0003") {
        cleanup();
        process.stdout.write("\nSetup cancelled.\n");
        process.exit(1);
      }

      if (char === "\r" || char === "\n") {
        cleanup();
        process.stdout.write("\n");
        resolve(password);
        return;
      }

      if (char === "\u007f" || char === "\b") {
        password = password.slice(0, -1);
        return;
      }

      if (char >= " " && char <= "~") {
        password += char;
      }
    }

    function cleanup() {
      stdin.removeListener("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    }

    stdin.on("data", onData);
  });
}

async function main() {
  try {
    console.log("\n=== Incident Response Agent: Admin Setup ===\n");

    const name = await ask("Admin name: ");
    const email = await ask("Admin email: ");
    const password = await askPassword("Admin password (minimum 12 characters): ");
    const confirm = await askPassword("Confirm password: ");

    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Enter a valid name and email address.");
    }

    if (password.length < 12 || password.length > 128) {
      throw new Error("Password must contain 12-128 characters.");
    }

    if (password !== confirm) {
      throw new Error("Passwords do not match.");
    }

    if (countUsers() !== 0) {
      throw new Error("An account was created during setup. Setup stopped.");
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const admin = createUser({
      name,
      email,
      passwordHash,
      role: "Admin"
    });

    console.log("\nAdmin account created successfully.");
    console.log("Name:", admin.name);
    console.log("Email:", admin.email);
    console.log("Role:", admin.role);
    console.log("Password: securely hashed and stored.");
  } catch (error) {
    console.error("\nAdmin setup failed:", error.message);
    process.exitCode = 1;
  } finally {
    rl.close();
  }
}

main();
