import { io } from 'socket.io-client';

const BACKEND_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

let interviewSocket = null;

export function getInterviewSocket() {
  if (!interviewSocket) {
    interviewSocket = io(`${BACKEND_URL}/interview`, {
      autoConnect: false,
      transports: ['websocket'],
    });
  }
  return interviewSocket;
}

export function disconnectInterviewSocket() {
  if (interviewSocket) {
    interviewSocket.disconnect();
    interviewSocket = null;
  }
}
