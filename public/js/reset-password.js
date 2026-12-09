const $ = selector => document.querySelector(selector);

const params = new URLSearchParams(location.hash.slice(1));
let resetToken = params.get("token") || "";

// Remove the token from the visible address bar after retrieving it.
history.replaceState(null, "", location.pathname + location.search);

function showMessage(message, isError = false) {
  const element = $("#resetPasswordMessage");

  if (!element) return;

  element.textContent = message;
  element.style.color = isError ? "#e06b6b" : "";
}

document.querySelectorAll("[data-toggle-password]").forEach(button => {
  button.addEventListener("click", () => {
    const input = document.querySelector(
      button.dataset.togglePassword
    );

    if (!input) return;

    const showing = input.type === "text";

    input.type = showing ? "password" : "text";
    button.textContent = showing ? "Show" : "Hide";
  });
});

if (!resetToken) {
  showMessage(
    "This password reset link is invalid or incomplete. Request a new one from the login page.",
    true
  );

  $("#resetPasswordBtn").disabled = true;
}

$("#resetPasswordForm").addEventListener("submit", async event => {
  event.preventDefault();

  if (!resetToken) {
    showMessage("Please request a new password reset link.", true);
    return;
  }

  const password = $("#resetPassword").value;
  const confirmation = $("#confirmResetPassword").value;
  const button = $("#resetPasswordBtn");

  if (password.length < 10 || password.length > 128) {
    showMessage(
      "Your password must contain minimum of 10 characters.",
      true
    );
    return;
  }

  if (password !== confirmation) {
    showMessage("The passwords do not match.", true);
    return;
  }

  button.disabled = true;
  button.textContent = "Updating password...";
  showMessage("");

  try {
    const response = await fetch("/api/auth/reset-password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        token: resetToken,
        password
      })
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        result.error ||
        result.message ||
        "Unable to reset your password. Request a new link and try again."
      );
    }

    resetToken = "";

    $("#resetPasswordForm").reset();

    showMessage(
      "Your password has been updated successfully. You can now sign in with your new password."
    );

    button.textContent = "Password updated";

  } catch (error) {
    showMessage(error.message, true);

    button.disabled = false;
    button.textContent = "Reset password";
  }
});