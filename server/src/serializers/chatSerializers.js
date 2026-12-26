// Only the sender's id and display name are exposed, never the email.
export function toChatMessageResponse(message, matchId) {
  return {
    id: message._id.toString(),
    matchId,
    user: { id: message.user.toString(), name: message.userName },
    text: message.text,
    createdAt: message.createdAt,
  };
}
