chrome.runtime.onMessage.addListener((msg, _sender, _sendResponse) => {
  if (msg?.type !== "notify") return;

  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: msg.title || "Privacy policy summary",
    message: msg.message || ""
  });
});

