import React, { useState, useEffect, useMemo } from "react";
import { GitBranch, Check, X } from "lucide-react";
import Swal from "sweetalert2";

import ConnectionPathModal from "./tree/ConnectionPathModal";
import {
  buildGraph,
  getLabel,
  normName,
  findConnectionPath,
} from "./tree/familyLogic";

import "../styles/Suggestions.css";

const SuggestedConnections = ({ socket, currentUser }) => {
  const [suggestions, setSuggestions] = useState([]);
  const [relationshipLabels, setRelationshipLabels] = useState({});
  const [pathSuggestion, setPathSuggestion] = useState(null);

  const [snapshot, setSnapshot] = useState({
    persons: [],
    relationships: [],
  });

  useEffect(() => {
    if (!socket || !currentUser) return;

    let active = true;

    const receiveState = (state) => {
      if (
        active &&
        Array.isArray(state?.persons) &&
        Array.isArray(state?.relationships)
      ) {
        setSnapshot(state);
      }
    };

    const fetchSuggestions = () => {
      socket.emit("tree:getSuggestions", (data) => {
        if (!active) return;

        if (!Array.isArray(data?.suggestions)) {
          console.error("Suggestion failed:", data?.error);
          return;
        }

        setSuggestions(data.suggestions);
        setRelationshipLabels(data.labels || {});
      });
    };

    const fetchData = () => {
      socket.emit("tree:get", receiveState);
      fetchSuggestions();
    };

    const handleTreeUpdate = (state) => {
      receiveState(state);
      fetchSuggestions();
    };

    socket.on("tree:state", handleTreeUpdate);
    socket.on("connect", fetchData);

    if (socket.connected) fetchData();

    return () => {
      active = false;
      socket.off("tree:state", handleTreeUpdate);
      socket.off("connect", fetchData);
    };
  }, [socket, currentUser]);

  const fullGraph = useMemo(
    () => buildGraph(snapshot),
    [snapshot]
  );

  const viewerId = useMemo(
    () =>
      snapshot.persons.find(
        (p) => normName(p.name) === normName(currentUser)
      )?.id,
    [snapshot, currentUser]
  );

 const answerSuggestion = (
    personId,
    accept,
    suggestionType = "person"
) => {
    if (!socket) return;

    socket.emit(
        "tree:respondSuggestion",
        {
            personId,
            accept,
            suggestionType
        },
        (res) => {
            if (!res?.ok) {
                Swal.fire({
                    title: "Suggestion unavailable",
                    text: res?.error ||
                        "Could not update suggestion.",
                    icon: "error",
                    confirmButtonColor: "#222"
                });
            }
        }
    );
};

  const suggestionLabel = (sg) => {
    if (sg.relation) return sg.relation;

    const label =
      relationshipLabels[sg.personId] ||
      (viewerId
        ? getLabel(fullGraph, viewerId, sg.personId)
        : "relative");

    return label === "Relative" ? "relative" : label;
  };

  const suggestionSteps = useMemo(() => {
    if (!pathSuggestion) return [];

    if (pathSuggestion.steps?.length > 1) {
      return pathSuggestion.steps;
    }

    if (!viewerId) return [];

    const steps = findConnectionPath(
      fullGraph,
      viewerId,
      pathSuggestion.personId
    );

    return steps.map((step, i) => ({
      ...step,
      relToYou:
        i === steps.length - 1
          ? `${
              relationshipLabels[step.id] ||
              getLabel(fullGraph, viewerId, step.id)
            } (suggested)`
          : relationshipLabels[step.id] ||
            getLabel(fullGraph, viewerId, step.id),
    }));
  }, [
    pathSuggestion,
    fullGraph,
    viewerId,
    relationshipLabels,
  ]);

  return (
    <>
      {suggestions.length > 0 && (
        <section
          className="suggest-panel"
          aria-label="Suggested connections"
        >
          <div className="suggest-panel-head">
            <span className="suggest-panel-title">
              Suggested Connections
            </span>

            <span className="suggest-count">
              {suggestions.length}
            </span>
          </div>

          <div className="suggest-list">
            {suggestions.map((sg) => (
              <article
                className="suggest-card"
                key={sg.personId}
              >
                <div className="suggest-avatar">
                  {(sg.personName || "?")
                    .charAt(0)
                    .toUpperCase()}
                </div>

                <div className="suggest-body">
                  <p className="suggest-text">
                    <strong>{sg.personName}</strong>
                    {" "}may be your{" "}
                    <strong>{suggestionLabel(sg)}</strong>
                  </p>

                  {sg.viaName && (
                    <p className="suggest-sub">
                      Connected through {sg.viaName}
                    </p>
                  )}

                  {sg.depth != null && (
                    <p className="suggest-sub">
                      Relationship depth: {sg.depth}
                    </p>
                  )}
                </div>

                <div className="suggest-actions">
                  <button
                    type="button"
                    className="suggest-btn suggest-btn-ghost"
                    onClick={() => setPathSuggestion(sg)}
                  >
                    <GitBranch size={15} />
                    Connection path
                  </button>

                  <button
                    type="button"
                    className="suggest-btn suggest-btn-primary"
                    onClick={() =>
    answerSuggestion(
        sg.personId,
        true,
        sg.suggestionType
    )
}
                  >
                    <Check size={15} />
                    Accept
                  </button>

                  <button
                    type="button"
                    className="suggest-btn suggest-btn-muted"
                    onClick={() =>
    answerSuggestion(
        sg.personId,
        false,
        sg.suggestionType
    )
}
                  >
                    <X size={15} />
                    Ignore
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {pathSuggestion && (
        <ConnectionPathModal
          steps={suggestionSteps}
          personName={pathSuggestion.personName}
          relation={suggestionLabel(pathSuggestion)}
          onClose={() => setPathSuggestion(null)}
        />
      )}
    </>
  );
};

export default SuggestedConnections;