// Fictional squads for the two demo teams. Any other team gets generic names,
// so the simulator can drive any match.
const SQUADS = {
  'Mumbai Mavericks': [
    'Arjun Mehta', 'Kabir Rao', 'Dev Malhotra', 'Rohan Iyer', 'Vikram Nair', 'Sameer Kulkarni',
    'Aditya Joshi', 'Nikhil Desai', 'Pranav Shetty', 'Yash Patil', 'Karan Bhosale',
  ],
  'Chennai Chargers': [
    'Arvind Subramanian', 'Karthik Raman', 'Siddharth Varma', 'Harish Kumar', 'Pradeep Natarajan',
    'Gautham Srinivasan', 'Vignesh Ravi', 'Naveen Balaji', 'Suresh Pillai', 'Manoj Krishnan', 'Bharath Selvam',
  ],
};

const SQUAD_SIZE = 11;
const BOWLER_COUNT = 5;

export function getSquad(teamName) {
  const battingOrder =
    SQUADS[teamName] ?? Array.from({ length: SQUAD_SIZE }, (_, index) => `${teamName} Player ${index + 1}`);
  // The last five in the batting order bowl, as in most T20 sides.
  return { battingOrder, bowlers: battingOrder.slice(SQUAD_SIZE - BOWLER_COUNT) };
}

// A fixed five-bowler rotation: nobody bowls two overs in a row, and in a
// 20-over innings each bowler bowls exactly 4 overs (the T20 limit). It depends
// only on the over number, so it survives a restart.
export function bowlerForOver(squad, over) {
  return squad.bowlers[over % squad.bowlers.length];
}
